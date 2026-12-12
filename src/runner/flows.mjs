// Flows: a document of steps (src/lib/flow.mjs) run as ordinary jobs. A step starts as soon as the steps it uses
// are done, so independent steps run side by side; a step with `each` is one job per item. Every job is a job anyone
// can open, cancel or reuse, and deterministic steps come from the cache when nothing changed, so running a flow
// again only redoes what is new.
//
// A flow's record is <stateDir>/flows/<id>.json, rewritten as it goes. A record still running when the service
// stopped reads as "interrupted"; its jobs are where the job store left them, and submitting the flow again picks
// the finished ones up from the cache.
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { checkFlow, fillIn } from '../lib/flow.mjs';
import { problem } from '../lib/problem.mjs';
import { TERMINAL } from './service.mjs';

export const FLOW_ID = /^flow_[0-9a-z]{8,40}$/;
const FLOW_TERMINAL = new Set(['succeeded', 'failed', 'canceled', 'interrupted']);

/**
 * @param {object} deps
 * @param {import('./types.mjs').Config} deps.config
 * @param {object} deps.service the job service (submit, wait, cancel)
 * @param {() => Date} [deps.now]
 */
export function createFlows({ config, service, now = () => new Date() }) {
  const dir = path.join(config.stateDir, 'flows');
  const live = new Map(); // id -> record (flows running in this process)
  const waiters = new Map(); // id -> Set<() => void>

  async function save(rec) {
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${rec.id}.json`);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(rec, null, 2)}\n`, 'utf8');
    await rename(tmp, file);
  }

  function publicRecord(rec) {
    const { _cancel, _saving, ...out } = rec;
    void _cancel;
    void _saving;
    return structuredClone(out);
  }

  /** Save the record (one write at a time, the latest state last) and wake whoever waits on it. */
  function changed(rec) {
    rec._saving = (rec._saving ?? Promise.resolve()).then(() => save(publicRecord(rec))).catch(() => {});
    if (FLOW_TERMINAL.has(rec.status)) {
      for (const wake of waiters.get(rec.id) ?? []) wake();
      waiters.delete(rec.id);
    }
  }

  async function readRecord(id) {
    const hit = live.get(id);
    if (hit) return publicRecord(hit);
    try {
      const rec = JSON.parse(await readFile(path.join(dir, `${id}.json`), 'utf8'));
      if (rec.status === 'running') rec.status = 'interrupted';
      return rec;
    } catch {
      return null;
    }
  }

  /** Run one step: its job, or one job per item of `each`. Resolves true when every job succeeded. */
  async function runStep(rec, step, def, done) {
    const scope = { vars: rec.flow.vars ?? {}, done };
    let items = [undefined];
    if (def.each !== undefined) {
      items = fillIn(def.each, scope);
      if (!Array.isArray(items)) throw new Error('`each` did not give a list');
      if (items.length > 1000) throw new Error('`each` gave more than 1000 items');
    }
    step.count = items.length;
    step.status = 'running';
    const jobs = [];
    for (let i = 0; i < items.length; i++) {
      if (rec._cancel) break;
      const input = fillIn(def.input ?? {}, def.each !== undefined ? { ...scope, item: items[i], index: i } : scope);
      const { job } = await service.submit({
        tool: def.tool,
        input,
        cache: def.cache ?? 'auto',
        label: def.label ?? `${rec.name ?? 'flow'} · ${def.id}${def.each !== undefined ? ` [${i}]` : ''}`,
        project: rec.flow.project ?? null,
        note: `step ${def.id} of flow ${rec.id}`,
        ...(def.timeout_s !== undefined ? { timeout_s: def.timeout_s } : {}),
      });
      jobs.push(job);
      step.jobs.push(job.id);
      changed(rec);
    }
    const finished = await Promise.all(
      jobs.map(async (job) => {
        let j = job;
        while (!TERMINAL.has(j.status)) j = await service.wait(job.id, { timeoutMs: 5000 });
        step.done = (step.done ?? 0) + 1;
        changed(rec);
        return j;
      }),
    );
    const bad = finished.find((j) => j.status !== 'succeeded');
    step.cached = finished.length > 0 && finished.every((j) => Boolean(j.cached_from));
    step.warnings = finished.flatMap((j) => j.result?.warnings ?? []).slice(0, 50);
    if (bad || rec._cancel) {
      step.status = bad?.status === 'canceled' || (!bad && rec._cancel) ? 'canceled' : 'failed';
      step.error = bad ? `${bad.id}: ${bad.error?.detail ?? bad.error?.message ?? bad.status}` : 'canceled';
      return false;
    }
    step.status = 'succeeded';
    done.set(def.id, {
      jobs: finished.map((j) => j.id),
      results: finished.map((j) => j.result ?? null),
      each: def.each !== undefined,
    });
    return true;
  }

  async function run(rec, checked) {
    const defs = new Map(rec.flow.steps.map((s) => [s.id, s]));
    const after = new Map(checked.steps.map((s) => [s.id, s.after]));
    const stepOf = new Map(rec.steps.map((s) => [s.id, s]));
    const done = new Map();
    const dead = new Set(); // failed or skipped steps
    const pending = new Set(checked.order);
    const running = new Map();
    const keepGoing = rec.flow.on_error === 'continue';
    let failed = null;
    while ((pending.size || running.size) && !rec._cancel && (keepGoing || !failed)) {
      for (const id of [...pending]) {
        const needs = after.get(id);
        if (needs.some((a) => dead.has(a))) {
          pending.delete(id);
          dead.add(id);
          stepOf.get(id).status = 'skipped';
          stepOf.get(id).error = `a step it uses did not succeed: ${needs.filter((a) => dead.has(a)).join(', ')}`;
          continue;
        }
        if (!needs.every((a) => done.has(a))) continue;
        pending.delete(id);
        const step = stepOf.get(id);
        running.set(
          id,
          runStep(rec, step, defs.get(id), done).then(
            (ok) => [id, ok],
            (e) => {
              step.status = 'failed';
              step.error = e?.detail ?? e?.message ?? String(e);
              const fields = e?.extras?.errors ?? e?.errors;
              if (Array.isArray(fields)) step.errors = fields;
              return [id, false];
            },
          ),
        );
      }
      changed(rec);
      if (!running.size) break;
      const [id, ok] = await Promise.race(running.values());
      running.delete(id);
      if (!ok) {
        dead.add(id);
        failed ??= id;
      }
    }
    if (running.size) {
      for (const id of running.keys()) {
        for (const job of stepOf.get(id).jobs) await service.cancel(job).catch(() => {});
      }
      await Promise.allSettled(running.values());
    }
    for (const s of rec.steps) if (s.status === 'waiting') s.status = 'skipped';
    rec.finished_at = now().toISOString();
    if (rec._cancel) rec.status = 'canceled';
    else if (failed) {
      rec.status = 'failed';
      const s = stepOf.get(failed);
      rec.error = `${failed} (${s.tool}): ${s.error ?? 'failed'}`;
    } else rec.status = 'succeeded';
    ended(rec);
  }

  /** The flow is over: write it, wake the waiters, and let go of it once the file holds the final state. */
  function ended(rec) {
    changed(rec);
    rec._saving.then(() => live.delete(rec.id));
  }

  return {
    /** Check a flow without running it: its errors, and what each step waits for. */
    check(doc) {
      const { errors, steps, order } = checkFlow(doc);
      return { ok: errors.length === 0, errors, steps, order };
    },

    /** Start a flow; returns its record at once. @throws invalid-request when the document is not a flow */
    async start(doc) {
      const checked = checkFlow(doc);
      if (checked.errors.length) throw problem('invalid-request', 'the flow is not valid', { errors: checked.errors });
      const id = `flow_${now().getTime().toString(36)}${randomBytes(4).toString('hex')}`;
      const rec = {
        id,
        name: doc.name ?? null,
        status: 'running',
        created_at: now().toISOString(),
        finished_at: null,
        error: null,
        steps: checked.order.map((sid) => {
          const s = checked.steps.find((x) => x.id === sid);
          return {
            id: s.id,
            tool: s.tool,
            after: s.after,
            status: 'waiting',
            count: null,
            done: 0,
            jobs: [],
            cached: false,
            error: null,
          };
        }),
        flow: structuredClone(doc),
      };
      live.set(id, rec);
      changed(rec);
      run(rec, checked).catch((e) => {
        rec.status = 'failed';
        rec.error = e?.message ?? String(e);
        rec.finished_at = now().toISOString();
        ended(rec);
      });
      return publicRecord(rec);
    },

    async get(id) {
      const rec = FLOW_ID.test(String(id)) ? await readRecord(id) : null;
      if (!rec) throw problem('not-found', `no flow "${id}"`);
      return rec;
    },

    /** The record once the flow has ended, or as it is after `timeoutMs`. */
    async wait(id, { timeoutMs = 0 } = {}) {
      const rec = live.get(id);
      if (rec && !FLOW_TERMINAL.has(rec.status) && timeoutMs > 0) {
        await new Promise((resolve) => {
          const set = waiters.get(id) ?? new Set();
          waiters.set(id, set);
          const timer = setTimeout(() => {
            set.delete(wake);
            resolve();
          }, timeoutMs);
          const wake = () => {
            clearTimeout(timer);
            resolve();
          };
          set.add(wake);
        });
      }
      return this.get(id);
    },

    /** Recent flows, newest first, without their documents. */
    async list({ limit = 20 } = {}) {
      let files = [];
      try {
        files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
      } catch {
        // no flows yet
      }
      const ids = new Set(files.map((f) => f.slice(0, -5)).filter((id) => FLOW_ID.test(id)));
      for (const id of live.keys()) ids.add(id);
      // ids start with the time in base 36, so the newest sort last
      const newest = [...ids].sort().reverse().slice(0, limit);
      const out = [];
      for (const id of newest) {
        const rec = await readRecord(id);
        if (!rec) continue;
        const { flow, ...rest } = rec;
        out.push({ ...rest, project: flow?.project ?? null });
      }
      return out;
    },

    /** Stop a running flow: its running jobs are canceled; finished steps keep their jobs. */
    async cancel(id) {
      const rec = live.get(id);
      if (!rec || FLOW_TERMINAL.has(rec.status)) return this.get(id);
      rec._cancel = true;
      for (const s of rec.steps) for (const job of s.jobs) await service.cancel(job).catch(() => {});
      return publicRecord(rec);
    },

    /** Wait until every record of this process has been written (tests, shutdown). */
    async settle() {
      await Promise.all([...live.values()].map((r) => r._saving));
    },
  };
}
