// Ref parsing and resolution: tool inputs point at files with workspace paths, "job:<id>/<out>" refs or
// "pin:<name>[#<out>]" refs. This module also snapshots small input files into the content-addressed blob store
// and computes the cache key that decides whether a job can be answered from a previous one.
import { copyFile, mkdir, readdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { canonical } from '../lib/canonical-json.mjs';
import { sha256, sha256File } from '../lib/hash.mjs';
import { JOB_ID } from '../lib/ids.mjs';
import { isReserved, isSafeOutputPath, relFromWorkspace, resolveWorkspacePath } from '../lib/paths.mjs';
import { Problem, problem } from '../lib/problem.mjs';
import { getPointer, setPointer } from '../registry/ajv.mjs';

/** A pin name: 1..128 chars, starts with a lowercase letter or digit, may contain "/" but never "#". */
export const PIN_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/;

const badRef = (why) => problem('unknown-ref', why);

/**
 * @typedef {{kind: 'path', path: string}
 *   | {kind: 'job', jobId: string, output: string}
 *   | {kind: 'pin', name: string, output: string|null}} ParsedRef
 */

/**
 * Parse a ref string. Paths are returned as-is (resolveRef validates them); malformed job:/pin: refs throw
 * a 422 `unknown-ref` Problem.
 * @param {string} s
 * @returns {ParsedRef}
 */
export function parseRef(s) {
  if (typeof s !== 'string' || s === '') throw badRef(`ref must be a non-empty string, got ${JSON.stringify(s)}`);
  if (s.startsWith('job:')) {
    const rest = s.slice(4);
    const slash = rest.indexOf('/');
    if (slash < 0) throw badRef(`job ref "${s}" needs an output path (job:<id>/<output>)`);
    const jobId = rest.slice(0, slash);
    const output = rest.slice(slash + 1);
    if (!JOB_ID.test(jobId)) throw badRef(`job ref "${s}" has an invalid job id "${jobId}"`);
    if (!isSafeOutputPath(output)) throw badRef(`job ref "${s}" has an invalid output path "${output}"`);
    return { kind: 'job', jobId, output };
  }
  if (s.startsWith('pin:')) {
    const rest = s.slice(4);
    const parts = rest.split('#');
    if (parts.length > 2) throw badRef(`pin ref "${s}" has more than one "#"`);
    const name = parts[0];
    const output = parts.length === 2 ? parts[1] : null;
    if (!PIN_NAME.test(name)) throw badRef(`pin ref "${s}" has an invalid name "${name}"`);
    if (output !== null && !isSafeOutputPath(output)) throw badRef(`pin ref "${s}" has an invalid output path`);
    return { kind: 'pin', name, output };
  }
  return { kind: 'path', path: s };
}

/** @param {string} rel @param {string} detail */
const notFound = (rel, detail) => {
  // A common slip: a job output written without its "job:" prefix ("job_0193…/mix.wav").
  const hint = /^job_[0-9a-f]{32}\//.test(String(rel)) ? ` (did you mean "job:${rel}"?)` : '';
  return new Problem(422, 'file-not-found', 'File not found', detail ?? `"${rel}" does not exist${hint}`);
};

/** Stat a resolved file and describe it. */
async function describeFile(abs, workspace, display) {
  let st;
  try {
    st = await stat(abs);
  } catch {
    throw notFound(display);
  }
  if (!st.isFile()) throw notFound(display);
  return { abs, path: relFromWorkspace(workspace, abs), sha256: await sha256File(abs), bytes: st.size };
}

/** Resolve a workspace path ref, requiring an existing regular file. */
async function resolvePath(rel, workspace) {
  const abs = await resolveWorkspacePath(workspace, rel);
  return describeFile(abs, workspace, rel);
}

/** The job whose out dir holds the files of `jobId`: itself, or the job it was answered from (up to 5 hops). */
function sourceJob(jobId, store) {
  const job = store.get(jobId);
  if (!job || job.deleted_at) throw badRef(`no job "${jobId}"`);
  if (job.status !== 'succeeded') throw badRef(`job ${jobId} is ${job.status}`);
  let source = job;
  for (let hops = 0; hops < 5 && source.cached_from; hops++) {
    const prev = store.get(source.cached_from);
    if (!prev || prev.deleted_at) throw badRef(`cached job "${source.cached_from}" does not exist`);
    source = prev;
  }
  return source;
}

/**
 * Resolve a job output, following cached_from up to 5 hops (the files live in the original job's out dir).
 * @returns {Promise<{abs: string, path: string, sha256: string, bytes: number, job: string, output: string}>}
 */
async function resolveJob(jobId, output, { workspace, store }) {
  const source = sourceJob(jobId, store);
  const outs = source.outputs ?? [];
  if (!outs.some((o) => o.name === output)) {
    const names = outs.map((o) => o.name).join(', ');
    throw badRef(`job ${jobId} has no output "${output}"${names ? ` (available: ${names})` : ''}`);
  }
  const abs = path.join(store.outDir(source.id), ...output.split('/'));
  const described = await describeFile(abs, workspace, `job:${jobId}/${output}`);
  return { ...described, job: jobId, output };
}

/** Resolve a pin ref from its target (blob, job+output, whole job, or path). */
async function resolvePin(parsed, { workspace, store, pins, blobDir }) {
  const p = pins.get(parsed.name);
  if (!p) throw badRef(`no pin named "${parsed.name}"`);
  const target = p.target ?? {};
  if (target.blob) {
    if (parsed.output !== null) throw badRef(`pin ${parsed.name} is content-addressed; drop "#${parsed.output}"`);
    const abs = path.join(blobDir, 'sha256', target.blob.slice(0, 2), target.blob);
    const described = await describeFile(abs, workspace, `pin:${parsed.name}`);
    return { ...described, kind: 'pin', output: null };
  }
  if (target.job && target.output) {
    if (parsed.output !== null && parsed.output !== target.output)
      throw badRef(`pin ${parsed.name} is job:${target.job}/${target.output}, not "#${parsed.output}"`);
    const r = await resolveJob(target.job, target.output, { workspace, store });
    return { ...r, kind: 'pin' };
  }
  if (target.job) {
    if (parsed.output === null) throw badRef(`pin ${parsed.name} targets a whole job; use pin:${parsed.name}#<output>`);
    const r = await resolveJob(target.job, parsed.output, { workspace, store });
    return { ...r, kind: 'pin' };
  }
  if (target.path) {
    const r = await resolvePath(target.path, workspace);
    return { ...r, kind: 'pin', output: null };
  }
  throw badRef(`pin ${parsed.name} has no target`);
}

/**
 * Resolve one ref to a concrete existing file.
 * @param {string} s
 * @param {{workspace: string, store: {get: (id: string) => object|undefined, outDir: (id: string) => string},
 *   pins: {get: (name: string) => object|undefined}, blobDir: string}} deps
 * @returns {Promise<{ref: string, kind: string, abs: string, path: string, sha256: string, bytes: number,
 *   job?: string, output?: string|null}>}
 */
export async function resolveRef(s, { workspace, store, pins, blobDir }) {
  const parsed = parseRef(s);
  if (parsed.kind === 'path') {
    const r = await resolvePath(parsed.path, workspace);
    return { ref: s, kind: 'path', ...r };
  }
  if (parsed.kind === 'job') {
    const r = await resolveJob(parsed.jobId, parsed.output, { workspace, store });
    return { ref: s, kind: 'job', ...r };
  }
  const r = await resolvePin(parsed, { workspace, store, pins, blobDir });
  return { ref: s, ...r };
}

/**
 * Copy a resolved file into the content-addressed blob store (idempotent).
 * @returns {Promise<string>} the blob path relative to the workspace, POSIX.
 */
async function snapshotBlob(abs, sha, { blobDir, workspace }) {
  const rel = path.posix.join('sha256', sha.slice(0, 2), sha);
  const dest = path.join(blobDir, ...rel.split('/'));
  try {
    await stat(dest);
  } catch {
    await mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.tmp`;
    await copyFile(abs, tmp);
    try {
      await rename(tmp, dest);
    } catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e;
    }
  }
  return relFromWorkspace(workspace, dest);
}

/**
 * Resolve every ref pointer of a validated input on a clone; never mutate `input`. Small workspace-path refs are
 * additionally snapshotted into the blob store. Job and pin refs are immutable already and never snapshotted.
 * @param {object} input validated input (refs still strings)
 * @param {string[]} refPointers JSON pointers collected from `x-mx-ref`
 * @param {{workspace: string, store: object, pins: object, blobDir: string}} deps
 * @param {{snapshotMaxBytes?: number}} [opts]
 * @returns {Promise<{resolvedInput: object, inputs: {pointer: string, ref: string, path: string, sha256: string,
 *   bytes: number, snapshot: string|null}[]}>}
 */
export async function resolveInputRefs(input, refPointers, deps, { snapshotMaxBytes = 5 * 1024 * 1024 } = {}) {
  const resolvedInput = structuredClone(input);
  const inputs = [];
  for (const pointer of refPointers) {
    const ref = getPointer(input, pointer);
    const r = await resolveRef(ref, deps);
    setPointer(resolvedInput, pointer, r.abs);
    let snapshot = null;
    if (r.kind === 'path' && r.bytes <= snapshotMaxBytes) snapshot = await snapshotBlob(r.abs, r.sha256, deps);
    inputs.push({ pointer, ref, path: r.path, sha256: r.sha256, bytes: r.bytes, snapshot });
  }
  return { resolvedInput, inputs };
}

/**
 * Cache key for a job: the tool name, the tool folder hash, the validated input with every ref pointer replaced
 * by the referenced file's sha256. Stable under object-key reordering.
 * @param {string} tool
 * @param {string} toolHash
 * @param {object} input validated input (refs as strings)
 * @param {{pointer: string, sha256: string}[]} inputs
 * @returns {string} sha256 hex
 */
export function cacheKey(tool, toolHash, input, inputs) {
  const withHashes = structuredClone(input);
  for (const i of inputs) setPointer(withHashes, i.pointer, { sha256: i.sha256 });
  return sha256(canonical({ tool, tool_hash: toolHash, input: withHashes }));
}

// ---- ref sets ----
// In a list of refs (a schema array whose items are `x-mx-ref`), one item may stand for many files:
//   "job:<id>"              every output of a job           "job:<id>/stills/*.png"   the outputs a pattern matches
//   "pin:<name>"            every output of a pinned job    "pin:<name>#*.wav"        the pinned job's outputs that match
//   "shots/*.png", "art/**/*.png"                           workspace files that match
// Patterns: "*" and "?" match inside one path segment, "**" matches any number of folders. A set is replaced by its
// members as ordinary refs, in natural order (a2 before a10), before the input is validated; so the tool, the cache
// key and the job record all see plain refs. A field that takes ONE ref never takes a set.

const HAS_GLOB = /[*?]/;
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** The most workspace entries a pattern may visit. */
const WALK_LIMIT = 20000;

/** A glob over POSIX paths as a RegExp. */
function globRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Is this item of a ref list a set? Malformed refs are left for resolveRef to report. */
export function isRefSet(s) {
  if (typeof s !== 'string') return false;
  if (s.startsWith('job:')) return !s.includes('/') || HAS_GLOB.test(s.slice(s.indexOf('/') + 1));
  if (s.startsWith('pin:')) return s.includes('#') && HAS_GLOB.test(s.slice(s.indexOf('#') + 1));
  return HAS_GLOB.test(s);
}

/** Workspace files matching a glob, as workspace-relative POSIX paths. */
async function globWorkspace(glob, workspace) {
  const segs = glob.split('/');
  const firstWild = segs.findIndex((x) => HAS_GLOB.test(x));
  const base = segs.slice(0, firstWild).join('/');
  const baseAbs = await resolveWorkspacePath(workspace, base || '.');
  const deep = glob.includes('**');
  const maxDepth = deep ? Number.POSITIVE_INFINITY : segs.length - firstWild;
  const re = globRegExp(glob);
  const found = [];
  let seen = 0;
  const walk = async (dirAbs, rel, depth) => {
    let entries;
    try {
      entries = await readdir(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (++seen > WALK_LIMIT) throw badRef(`"${glob}" looks at more than ${WALK_LIMIT} files; narrow it`);
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (isReserved(childRel)) continue;
      if (e.isDirectory()) {
        if (depth < maxDepth) await walk(path.join(dirAbs, e.name), childRel, depth + 1);
      } else if (e.isFile() && re.test(childRel)) found.push(childRel);
    }
  };
  await walk(baseAbs, base, 1);
  return found;
}

/**
 * The members of one set, as ordinary refs in natural order.
 * @param {string} s a string isRefSet() accepts
 * @param {{workspace: string, store: object, pins: object}} deps
 * @returns {Promise<string[]>} @throws a 422 `unknown-ref` Problem when nothing matches
 */
export async function expandRefSet(s, { workspace, store, pins }) {
  let members;
  if (s.startsWith('job:')) {
    const slash = s.indexOf('/');
    const jobId = slash < 0 ? s.slice(4) : s.slice(4, slash);
    if (!JOB_ID.test(jobId)) throw badRef(`job ref "${s}" has an invalid job id "${jobId}"`);
    const re = slash < 0 ? null : globRegExp(s.slice(slash + 1));
    const names = (sourceJob(jobId, store).outputs ?? []).map((o) => o.name).filter((n) => !re || re.test(n));
    members = names.sort(natural.compare).map((n) => `job:${jobId}/${n}`);
  } else if (s.startsWith('pin:')) {
    const hash = s.indexOf('#');
    const name = s.slice(4, hash);
    const p = PIN_NAME.test(name) ? pins.get(name) : null;
    if (!p) throw badRef(`no pin named "${name}"`);
    const target = p.target ?? {};
    if (!target.job || target.output) throw badRef(`pin ${name} is one file, not a job; a pattern needs a pinned job`);
    const re = globRegExp(s.slice(hash + 1));
    const names = (sourceJob(target.job, store).outputs ?? []).map((o) => o.name).filter((n) => re.test(n));
    members = names.sort(natural.compare).map((n) => `pin:${name}#${n}`);
  } else {
    members = (await globWorkspace(s, workspace)).sort(natural.compare);
  }
  if (!members.length) throw badRef(`"${s}" matches no files`);
  return members;
}

/** A whole pinned job in a list: "pin:<name>" whose target is a job with no output named. */
function pinnedJob(s, pins) {
  if (typeof s !== 'string' || !s.startsWith('pin:') || s.includes('#')) return false;
  const p = PIN_NAME.test(s.slice(4)) ? pins.get(s.slice(4)) : null;
  return Boolean(p?.target?.job && !p.target.output);
}

/**
 * Expand the ref sets of an input, before validation. Only arrays whose item schema is `x-mx-ref` are touched; the
 * input is returned unchanged (the same object) when it holds no set.
 * @param {object} input the request's input @param {object} schema the tool's input_schema
 * @param {{workspace: string, store: object, pins: object}} deps
 * @returns {Promise<object>}
 */
export async function expandRefSets(input, schema, deps) {
  if (!input || typeof input !== 'object' || !schema) return input;
  const defs = schema.$defs ?? {};
  const deref = (sch) => {
    let cur = sch;
    for (let i = 0; i < 8 && cur && typeof cur.$ref === 'string' && cur.$ref.startsWith('#/$defs/'); i++)
      cur = defs[cur.$ref.slice(8)];
    return cur;
  };
  let changed = false;
  const visit = async (value, sch) => {
    const s = deref(sch);
    if (!s || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      const items = deref(s.items);
      if (!items) return value;
      if (items['x-mx-ref'] === true) {
        const out = [];
        for (const item of value) {
          if (isRefSet(item)) out.push(...(await expandRefSet(item, deps)));
          else if (pinnedJob(item, deps.pins)) out.push(...(await expandRefSet(`${item}#**`, deps)));
          else {
            out.push(item);
            continue;
          }
          changed = true;
        }
        return out;
      }
      const out = [];
      for (const item of value) out.push(await visit(item, items));
      return out;
    }
    const props = s.properties ?? {};
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const sub = props[k] ?? (typeof s.additionalProperties === 'object' ? s.additionalProperties : null);
      out[k] = sub ? await visit(v, sub) : v;
    }
    return out;
  };
  const expanded = await visit(input, schema);
  return changed ? expanded : input;
}
