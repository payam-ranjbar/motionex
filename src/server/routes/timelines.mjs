// Timeline routes: the editable cut of a project, shared by the human (the editor page at /edit) and agents.
//   GET    /v1/timelines                        every timeline (name, rev, title, project, length, last change)
//   GET    /v1/timelines/:name                  {name, rev, updated_at, updated_by, duration_s, timeline}
//                                               ?since=<rev>&wait=<s> holds the request until a later revision exists
//   PUT    /v1/timelines/:name                  create it (201); replacing an existing one needs ?base_rev=<rev>.
//                                               Body: the document, or {timeline, base_rev?, author?, note?}
//   DELETE /v1/timelines/:name                  move it aside (timelines/.removed/ in the state dir)
//   POST   /v1/timelines/:name/ops              {ops: [...], base_rev?, author?, note?}: one batch, all or nothing
//   POST   /v1/timelines/:name/undo             {base_rev?, author?, note?}: undo the latest change still in effect
//   POST   /v1/timelines/:name/revert           {to_rev, base_rev?, author?, note?}: restore an earlier revision
//   GET    /v1/timelines/:name/history          the batches after ?since=<rev> (?limit=, newest last)
//   GET    /v1/timelines/:name/events           text/event-stream: "timeline" once, then "change" per batch,
//                                               "render" per step of a render, and "file" when the project's
//                                               timeline.json was edited into something invalid ({file, errors})
//   GET    /v1/timelines/_schema                the timeline's fields and every engine slot, with the schema of
//                                               each derived from the tools loaded now (what the editor's forms use)
//   POST   /v1/timelines/:name/plan             {from_s?, to_s?, overrides?}: the jobs a render would run, exactly
//   POST   /v1/timelines/:name/render           {from_s?, to_s?, overrides?, author?}: start a render (202)
//   GET    /v1/timelines/:name/renders          the renders of a timeline, newest first
//   GET    /v1/timelines/:name/renders/:id      one render: its stages, their jobs and progress, the output
//   POST   /v1/timelines/:name/renders/:id/cancel
//   GET    /v1/projects                         the workspace's projects (folders of MX_PROJECTS_DIR), each with
//                                               its timeline (named like the folder, kept in <folder>/timeline.json)
//   GET    /edit                                the editor page (?t=<name>; without it, the projects and
//                                               timelines); its scripts are under /ui/
import { readFile } from 'node:fs/promises';
import { problem } from '../../lib/problem.mjs';
import { OP_NAMES, RENDER_SECTIONS, TRACK_KINDS } from '../../lib/timeline-doc.mjs';
import { CORE_SCHEMAS, slotSchemas } from '../../lib/timeline-engine.mjs';

const PAGE = new URL('../ui/edit.html', import.meta.url);
/** The editor's own files, served under /ui/. */
const UI_FILES = { 'edit.js': 'text/javascript', 'schema-form.js': 'text/javascript', 'edit.css': 'text/css' };
/** The longest a request may wait for a change, in seconds (as for jobs). */
const MAX_WAIT_S = 300;
/** A comment line on the event stream this often keeps proxies and browsers from closing it. */
const HEARTBEAT_MS = 15_000;

function intParam(query, key, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = query.get(key);
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw problem('invalid-request', `?${key} must be a whole number from ${min} to ${max}`, {
      errors: [{ field: `/${key}`, message: `must be an integer between ${min} and ${max}` }],
    });
  }
  return n;
}

function objectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw problem('invalid-request', 'the body must be a JSON object', {
      errors: [{ field: '/', message: 'must be an object' }],
    });
  }
  return body;
}

/**
 * An AbortSignal that fires when the client goes away. It listens on the response: a request's own "close" fires as
 * soon as its body has been read, which for a GET is at once.
 */
function closedSignal(res) {
  const ac = new AbortController();
  res.once('close', () => ac.abort());
  return ac.signal;
}

/**
 * Register the timeline routes.
 * @param {{add: (method: string, pattern: string, handler: Function) => void}} router
 * @param {{config: object, timelines?: ReturnType<typeof import('../../runner/timelines.mjs').createTimelines>}} deps
 */
export function register(router, deps) {
  const tl = () => {
    if (!deps.timelines) throw problem('not-ready', 'the timeline store is not open');
    return deps.timelines;
  };

  const renders = () => {
    if (!deps.renders) throw problem('not-ready', 'timeline renders are not available');
    return deps.renders;
  };

  router.add('GET', '/v1/timelines', async () => ({ timelines: await tl().list() }));
  router.add('GET', '/v1/projects', async () => tl().projects());

  // Registered before /:name: a timeline name cannot start with "_".
  router.add('GET', '/v1/timelines/_schema', () => ({
    format: 'timeline/1',
    ops: OP_NAMES,
    track_kinds: TRACK_KINDS,
    render_sections: RENDER_SECTIONS,
    core: CORE_SCHEMAS,
    slots: slotSchemas(deps.registry),
  }));

  router.add('GET', '/v1/timelines/:name', async (_req, res, ctx) => {
    const since = intParam(ctx.query, 'since');
    const wait = intParam(ctx.query, 'wait', { max: MAX_WAIT_S }) ?? 0;
    if (since === undefined || wait === 0) return tl().get(ctx.params.name);
    return tl().waitPast(ctx.params.name, since, wait * 1000, closedSignal(res));
  });

  router.add('PUT', '/v1/timelines/:name', async (_req, _res, ctx) => {
    const body = objectBody(await ctx.readJson(deps.config.maxJsonBytes));
    const wrapped = body.timeline !== undefined && body.format === undefined;
    const doc = wrapped ? body.timeline : body;
    const opts = wrapped
      ? { base_rev: body.base_rev, author: body.author, note: body.note }
      : { base_rev: intParam(ctx.query, 'base_rev'), author: ctx.query.get('author') ?? undefined };
    const out = await tl().put(ctx.params.name, doc, opts);
    const { created, ...view } = out;
    return { status: created ? 201 : 200, body: view };
  });

  router.add('DELETE', '/v1/timelines/:name', async (_req, _res, ctx) => tl().remove(ctx.params.name));

  router.add('POST', '/v1/timelines/:name/ops', async (_req, _res, ctx) => {
    const body = objectBody(await ctx.readJson(deps.config.maxJsonBytes));
    return tl().apply(ctx.params.name, body);
  });

  router.add('POST', '/v1/timelines/:name/undo', async (_req, _res, ctx) => {
    const body = objectBody((await ctx.readJson(deps.config.maxJsonBytes).catch(() => ({}))) ?? {});
    return tl().undo(ctx.params.name, body);
  });

  router.add('POST', '/v1/timelines/:name/revert', async (_req, _res, ctx) => {
    const body = objectBody(await ctx.readJson(deps.config.maxJsonBytes));
    return tl().revert(ctx.params.name, body);
  });

  router.add('POST', '/v1/timelines/:name/plan', async (_req, _res, ctx) => {
    const body = objectBody((await ctx.readJson(deps.config.maxJsonBytes).catch(() => ({}))) ?? {});
    return renders().plan(ctx.params.name, body);
  });

  router.add('POST', '/v1/timelines/:name/render', async (_req, _res, ctx) => {
    const body = objectBody((await ctx.readJson(deps.config.maxJsonBytes).catch(() => ({}))) ?? {});
    const rec = await renders().start(ctx.params.name, body, { author: body.author });
    return { status: 202, body: rec, headers: { Location: `/v1/timelines/${ctx.params.name}/renders/${rec.id}` } };
  });

  router.add('GET', '/v1/timelines/:name/renders', async (_req, _res, ctx) => ({
    renders: await renders().list(ctx.params.name, { limit: intParam(ctx.query, 'limit', { min: 1, max: 500 }) ?? 20 }),
  }));

  router.add('GET', '/v1/timelines/:name/renders/:id', async (_req, _res, ctx) =>
    renders().get(ctx.params.name, ctx.params.id),
  );

  router.add('POST', '/v1/timelines/:name/renders/:id/cancel', async (_req, _res, ctx) =>
    renders().cancel(ctx.params.name, ctx.params.id),
  );

  router.add('GET', '/v1/timelines/:name/history', async (_req, _res, ctx) =>
    tl().history(ctx.params.name, {
      since: intParam(ctx.query, 'since') ?? 0,
      limit: intParam(ctx.query, 'limit', { min: 1, max: 10_000 }) ?? 200,
    }),
  );

  // Server-sent events: the whole timeline once, then every change with the whole timeline after it (timelines are
  // small, and a client that only ever replaces its copy cannot drift from the server).
  router.add('GET', '/v1/timelines/:name/events', async (_req, res, ctx) => {
    const store = tl();
    const name = ctx.params.name;
    const pending = [];
    let open = false;
    const send = (event, data) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\n${data.rev ? `id: ${data.rev}\n` : ''}data: ${JSON.stringify(data)}\n\n`);
    };
    // Subscribe before reading, so no change between the read and the subscription is lost.
    const kindOf = (e) => (e.removed ? 'removed' : e.render ? 'render' : e.file_problem ? 'file' : 'change');
    const payload = (e) => e.render ?? e.file_problem ?? e;
    const stop = store.subscribe(name, (e) => (open ? send(kindOf(e), payload(e)) : pending.push(e)));
    let first;
    try {
      first = await store.get(name);
    } catch (e) {
      stop();
      throw e;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    send('timeline', first);
    open = true;
    for (const e of pending)
      if (e.removed || e.render || e.file_problem || e.rev > first.rev) send(kindOf(e), payload(e));
    const beat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
    }, HEARTBEAT_MS);
    await new Promise((resolve) => res.once('close', resolve));
    clearInterval(beat);
    stop();
  });

  router.add('GET', '/edit', async () => ({
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    body: await readFile(PAGE, 'utf8'),
  }));

  router.add('GET', '/ui/:file', async (_req, _res, ctx) => {
    const type = UI_FILES[ctx.params.file];
    if (!type) throw problem('not-found', `no editor file "${ctx.params.file}"`);
    return {
      status: 200,
      headers: { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' },
      body: await readFile(new URL(`../ui/${ctx.params.file}`, import.meta.url), 'utf8'),
    };
  });
}
