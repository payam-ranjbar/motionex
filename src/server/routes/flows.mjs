// Flow routes: several jobs in one document, where a step may use what an earlier step made (src/lib/flow.mjs).
//   POST /v1/flows?wait=<s>        start a flow (the body is the flow document); 200 when it has ended, else 202
//   POST /v1/flows/check           check a flow without running it: errors, and what each step waits for
//   GET  /v1/flows?limit=<n>       recent flows, newest first
//   GET  /v1/flows/:id?wait=<s>    one flow: its steps, their jobs and state
//   POST /v1/flows/:id/cancel
import { problem } from '../../lib/problem.mjs';

const MAX_WAIT_S = 300;
const ENDED = new Set(['succeeded', 'failed', 'canceled', 'interrupted']);

function waitMs(ctx) {
  const raw = ctx.query.get('wait');
  if (raw === null || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0)
    throw problem('invalid-request', `?wait must be a number (got ${JSON.stringify(raw)})`);
  return Math.min(n, MAX_WAIT_S) * 1000;
}

/**
 * Register the `/v1/flows` routes.
 * @param {{add: (method: string, pattern: string, handler: Function) => void}} router
 * @param {{config: import('../../runner/types.mjs').Config, flows?: object}} deps
 */
export function register(router, deps) {
  const flows = () => {
    if (!deps.flows) throw problem('not-ready', 'flows are not available');
    return deps.flows;
  };

  router.add('POST', '/v1/flows', async (_req, _res, ctx) => {
    const doc = await ctx.readJson(deps.config.maxJsonBytes);
    let rec = await flows().start(doc);
    const ms = waitMs(ctx);
    if (ms > 0) rec = await flows().wait(rec.id, { timeoutMs: ms });
    return { status: ENDED.has(rec.status) ? 200 : 202, body: rec, headers: { Location: `/v1/flows/${rec.id}` } };
  });

  router.add('POST', '/v1/flows/check', async (_req, _res, ctx) =>
    flows().check(await ctx.readJson(deps.config.maxJsonBytes)),
  );

  router.add('GET', '/v1/flows', async (_req, _res, ctx) => {
    const raw = ctx.query.get('limit');
    const limit = raw === null ? 20 : Number(raw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw problem('invalid-request', '?limit must be an integer between 1 and 500');
    }
    return { flows: await flows().list({ limit }) };
  });

  router.add(
    'GET',
    '/v1/flows/:id',
    async (_req, _res, ctx) => await flows().wait(ctx.params.id, { timeoutMs: waitMs(ctx) }),
  );

  router.add('POST', '/v1/flows/:id/cancel', async (_req, _res, ctx) => await flows().cancel(ctx.params.id));
}
