// Timeline renders: a timeline compiled into engine jobs (src/lib/timeline-engine.mjs) and run as ordinary jobs, so
// every step of a render is a job anyone can open, cancel, reuse or run again by hand: frames of the video clips
// (media.ffmpeg), the picture (picture.render of the compositor page), the mix (audio.mix), the mux (media.mux) and,
// when asked, the delivery encode (media.encode). Stages run as soon as the stages they need are done.
//
// A render's record is <stateDir>/timelines/<name>/renders/<id>.json, rewritten as it goes; every change to it is
// published on the timeline's channel, so the editor shows it live. A record still running when the service stopped
// reads as "interrupted"; its jobs are where the job store left them.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { relFromWorkspace } from '../lib/paths.mjs';
import { problem } from '../lib/problem.mjs';
import { mergePatch, RENDER_SECTIONS, TIMELINE_NAME } from '../lib/timeline-doc.mjs';
import { compileRender, STAGE_REF } from '../lib/timeline-engine.mjs';
import { resolveRef } from './refs.mjs';
import { TERMINAL } from './service.mjs';

const COMPOSITOR_JS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'lib',
  'browser',
  'timeline',
  'compositor.js',
);
const RENDER_ID = /^r_[0-9a-z]{8,40}$/;

/** The compositor page: it draws MX_COMPOSITION (a picture.render global) with the timeline compositor. */
function compositorHtml(version) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>timeline compositor</title></head>
<body>
<script src="/_mx/lib/timeline/compositor.js?v=${version}"></script>
<script>MXCompositor.mount(window.MX_COMPOSITION);</script>
</body></html>
`;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Replace every `stage:<id>/<output>` string with the job ref of that stage's job. */
function substitute(value, jobs) {
  if (typeof value === 'string') {
    const m = STAGE_REF.exec(value);
    if (!m) return value;
    const job = jobs.get(m[1]);
    if (!job) throw new Error(`stage ${m[1]} has no job yet`);
    return `job:${job}/${m[2]}`;
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, jobs));
  if (isObj(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, jobs)]));
  return value;
}

/**
 * @param {object} deps
 * @param {import('./types.mjs').Config} deps.config
 * @param {object} deps.service the job service (submit, get, wait, cancel)
 * @param {object} deps.store the job store
 * @param {object} deps.pins
 * @param {object} deps.timelines the timeline store
 * @param {(doc: object, at?: string) => {field: string, message: string}[]} deps.checker the engine checker
 * @param {() => Date} [deps.now]
 */
export function createTimelineRenders({ config, service, store, pins, timelines, checker, now = () => new Date() }) {
  const workspace = config.workspace;
  const live = new Map(); // `${name}/${id}` -> record (renders running in this process)
  let pagePromise = null;

  const dirOf = (name) => path.join(config.stateDir, 'timelines', name, 'renders');
  const refDeps = () => ({ workspace, store, pins, blobDir: store.blobDir() });

  /** Write the compositor page (named by its content and the compositor's) and return its workspace path. */
  function compositorPage() {
    pagePromise ??= (async () => {
      const js = await readFile(COMPOSITOR_JS);
      const version = createHash('sha256').update(js).digest('hex').slice(0, 12);
      const html = compositorHtml(version);
      const hash = createHash('sha256').update(html).digest('hex').slice(0, 12);
      const abs = path.join(config.stateDir, 'compositor', `timeline-${hash}.html`);
      const rel = relFromWorkspace(workspace, abs);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel))
        throw problem(
          'invalid-request',
          'renders need the state folder inside the workspace (MX_STATE_DIR is outside it), because the capture browser loads the compositor page from the workspace',
        );
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, html, 'utf8');
      return rel;
    })().catch((e) => {
      pagePromise = null;
      throw e;
    });
    return pagePromise;
  }

  async function resolve(ref) {
    const r = await resolveRef(ref, refDeps());
    return { rel: r.path, sha256: r.sha256 };
  }

  /** Check render overrides against the engine schemas (they merge over the timeline's own render settings). */
  function checkOverrides(doc, overrides) {
    if (overrides === undefined || overrides === null) return [];
    if (!isObj(overrides))
      return [{ field: '/overrides', message: 'must be an object {picture?, frames?, mix?, mux?, deliver?}' }];
    const errors = [];
    const render = structuredClone(doc.render ?? {});
    for (const [k, v] of Object.entries(overrides)) {
      if (!RENDER_SECTIONS.includes(k)) errors.push({ field: `/overrides/${k}`, message: 'unknown render section' });
      else if (!isObj(v)) errors.push({ field: `/overrides/${k}`, message: 'must be an object of settings' });
      else render[k] = mergePatch(render[k] ?? {}, v);
    }
    if (errors.length) return errors;
    return checker({ ...doc, render }).map((e) => ({ ...e, field: e.field.replace(/^\/render\//, '/overrides/') }));
  }

  function readRange(opts) {
    const range = {};
    for (const k of ['from_s', 'to_s']) {
      const v = opts?.[k];
      if (v === undefined || v === null || v === '') continue;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw problem('invalid-request', `${k} must be a number of seconds, 0 or more`);
      range[k] = n;
    }
    return range;
  }

  /**
   * The jobs a render of the timeline would run now, with their exact inputs (stage outputs as stage:<id>/<output>).
   * Nothing is run; problems are listed in `errors`.
   */
  async function plan(name, opts = {}) {
    const view = await timelines.get(name);
    const doc = view.timeline;
    const range = readRange(opts);
    const errors = checkOverrides(doc, opts.overrides);
    const compiled = errors.length
      ? { range, stages: [], output: null, warnings: [], errors: [], render: doc.render ?? {} }
      : await compileRender(doc, {
          range,
          overrides: opts.overrides ?? undefined,
          resolve,
          compositorPage: await compositorPage(),
          merge: mergePatch,
        });
    return { name, rev: view.rev, ...compiled, errors: [...errors, ...compiled.errors] };
  }

  // ---- records

  async function save(rec) {
    await mkdir(dirOf(rec.name), { recursive: true });
    const file = path.join(dirOf(rec.name), `${rec.id}.json`);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(rec, null, 2)}\n`, 'utf8');
    await rename(tmp, file);
  }

  /** Save and publish a record, at most a few times a second unless `now` is set. */
  function changed(rec, force = false) {
    const t = Date.now();
    if (!force && rec._saved && t - rec._saved < 400) {
      if (!rec._timer)
        rec._timer = setTimeout(() => {
          rec._timer = null;
          changed(rec, true);
        }, 400);
      return;
    }
    rec._saved = t;
    const out = publicRecord(rec);
    save(out).catch(() => {});
    timelines.publish(rec.name, { render: out });
  }

  function publicRecord(rec) {
    const { _saved, _timer, _cancel, ...out } = rec;
    void _saved;
    void _timer;
    void _cancel;
    return structuredClone(out);
  }

  async function readRecord(name, id) {
    const hit = live.get(`${name}/${id}`);
    if (hit) return publicRecord(hit);
    try {
      const rec = JSON.parse(await readFile(path.join(dirOf(name), `${id}.json`), 'utf8'));
      if (rec.status === 'running') rec.status = 'interrupted';
      return rec;
    } catch {
      return null;
    }
  }

  // ---- running

  async function runStage(rec, stage, jobs, doc) {
    let input = substitute(stage.input, jobs);
    if (stage.id === 'picture') {
      // Frames layers need the folder their frames job wrote, as a URL of the capture server.
      for (const layer of input.globals?.MX_COMPOSITION?.layers ?? []) {
        if (layer.kind !== 'frames') continue;
        const f = layer.frames;
        const r = await resolveRef(`job:${jobs.get(f.stage)}/${f.first}`, refDeps());
        f.base = `/w/${path.posix.dirname(r.path).split('/').map(encodeURIComponent).join('/')}/`;
      }
      input = structuredClone(input);
    }
    const { job } = await service.submit({
      tool: stage.tool,
      input,
      cache: stage.cache ?? 'auto',
      label: `timeline ${rec.name} · ${stage.id}`,
      project: doc.project ?? null,
      note: `render ${rec.id} of timeline ${rec.name} at revision ${rec.rev}`,
    });
    stage.job = job.id;
    stage.status = job.status;
    jobs.set(stage.id, job.id);
    changed(rec);
    let j = job;
    while (!TERMINAL.has(j.status)) {
      j = await service.wait(job.id, { timeoutMs: 1000 });
      const p = j.progress ?? {};
      if (stage.status !== j.status || stage.progress !== p.fraction || stage.message !== p.message) {
        stage.status = j.status;
        stage.progress = p.fraction ?? null;
        stage.message = p.message ?? null;
        changed(rec);
      }
    }
    stage.status = j.status;
    stage.cached = Boolean(j.cached_from);
    stage.warnings = j.result?.warnings ?? [];
    if (j.status !== 'succeeded') stage.error = j.error?.detail ?? j.error?.message ?? j.status;
    changed(rec, true);
    return j.status === 'succeeded';
  }

  async function run(rec, doc) {
    const jobs = new Map();
    const done = new Set();
    const pending = new Map(rec.stages.map((s) => [s.id, s]));
    const running = new Map();
    let failed = null;
    while ((pending.size || running.size) && !failed && !rec._cancel) {
      for (const [id, s] of pending) {
        if (!s.after.every((a) => done.has(a))) continue;
        pending.delete(id);
        running.set(
          id,
          runStage(rec, s, jobs, doc).then(
            (ok) => [id, ok],
            (e) => {
              s.status = 'failed';
              s.error = e?.detail ?? e?.message ?? String(e);
              return [id, false];
            },
          ),
        );
      }
      if (!running.size) break;
      const [id, ok] = await Promise.race(running.values());
      running.delete(id);
      if (ok) done.add(id);
      else failed = id;
    }
    if (failed || rec._cancel) {
      for (const id of running.keys()) {
        const s = rec.stages.find((x) => x.id === id);
        if (s?.job) await service.cancel(s.job).catch(() => {});
      }
      await Promise.allSettled(running.values());
    }
    for (const s of rec.stages) if (s.status === 'waiting') s.status = rec._cancel || failed ? 'skipped' : s.status;
    rec.finished_at = now().toISOString();
    if (rec._cancel) rec.status = 'canceled';
    else if (failed) {
      rec.status = 'failed';
      const s = rec.stages.find((x) => x.id === failed);
      rec.error = `${failed} (${s?.tool}): ${s?.error ?? 'failed'}`;
    } else {
      rec.status = 'succeeded';
      const job = jobs.get(rec.output.stage);
      rec.output = {
        ...rec.output,
        job,
        ref: `job:${job}/${rec.output.name}`,
        url: `/v1/jobs/${job}/outputs/${rec.output.name.split('/').map(encodeURIComponent).join('/')}`,
      };
    }
    live.delete(`${rec.name}/${rec.id}`);
    changed(rec, true);
  }

  return {
    compositorPage,
    plan,

    /** Start a render; returns its record at once. */
    async start(name, opts = {}, { author } = {}) {
      const p = await plan(name, opts);
      if (p.errors.length)
        throw problem('invalid-request', 'the timeline cannot be rendered as it is', { errors: p.errors });
      const view = await timelines.get(name);
      const id = `r_${now().getTime().toString(36)}${randomBytes(4).toString('hex')}`;
      const rec = {
        id,
        name,
        rev: p.rev,
        status: 'running',
        created_at: now().toISOString(),
        finished_at: null,
        author: typeof author === 'string' && author ? author.slice(0, 120) : 'anonymous',
        range: p.range,
        ...(opts.overrides ? { overrides: opts.overrides } : {}),
        warnings: p.warnings,
        output: p.output,
        error: null,
        stages: p.stages.map((s) => ({
          ...s,
          job: null,
          status: 'waiting',
          progress: null,
          message: null,
          cached: false,
          error: null,
        })),
      };
      live.set(`${name}/${id}`, rec);
      changed(rec, true);
      run(rec, view.timeline).catch((e) => {
        rec.status = 'failed';
        rec.error = e?.message ?? String(e);
        live.delete(`${name}/${id}`);
        changed(rec, true);
      });
      return publicRecord(rec);
    },

    /** The renders of a timeline, newest first. */
    async list(name, { limit = 20 } = {}) {
      if (!TIMELINE_NAME.test(name)) throw problem('not-found', `no timeline "${name}"`);
      let files = [];
      try {
        files = (await readdir(dirOf(name))).filter((f) => f.endsWith('.json'));
      } catch {
        // no renders yet
      }
      const ids = files.map((f) => f.slice(0, -5)).filter((id) => RENDER_ID.test(id));
      for (const key of live.keys()) {
        const [n, id] = key.split('/');
        if (n === name && !ids.includes(id)) ids.push(id);
      }
      const out = [];
      for (const id of ids) {
        const rec = await readRecord(name, id);
        if (rec) out.push(rec);
      }
      return out.sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, limit);
    },

    async get(name, id) {
      const rec = RENDER_ID.test(id) && TIMELINE_NAME.test(name) ? await readRecord(name, id) : null;
      if (!rec) throw problem('not-found', `timeline "${name}" has no render "${id}"`);
      return rec;
    },

    /** Stop a running render: its running jobs are canceled; finished stages keep their jobs. */
    async cancel(name, id) {
      const rec = live.get(`${name}/${id}`);
      if (!rec) return this.get(name, id);
      rec._cancel = true;
      for (const s of rec.stages) if (s.job && !TERMINAL.has(s.status)) await service.cancel(s.job).catch(() => {});
      return publicRecord(rec);
    },
  };
}
