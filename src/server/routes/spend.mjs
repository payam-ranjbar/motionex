// Spend routes: what paid providers cost in this workspace, the budgets that stop overspending, and a way to record
// money spent outside the service (a subscription tool, a top-up) so the report is whole.
//   GET  /v1/spend            totals and groups (?project= &provider= &since= &until= &group=project|provider|model|tool|day|month|billing)
//   GET  /v1/spend/entries    the settled charges, newest first (same filters, &limit=)
//   POST /v1/spend            record an outside charge {provider, amount_usd, project?, model?, billing?, units?, unit?, note?, at?}
//   GET  /v1/spend/budgets    the budgets with what is spent, reserved and left
//   PUT  /v1/spend/budgets    replace them: {"budgets": [{id, limit_usd, period: total|day|month, project?, provider?, note?}]}
//   GET  /v1/prices           the price tables the providers estimate from (prices/<provider>.json)

import { listPrices } from '../../lib/prices.mjs';
import { problem } from '../../lib/problem.mjs';

/** The filters of a spend query. */
function filters(query) {
  const f = {};
  for (const k of ['project', 'provider', 'since', 'until', 'group']) {
    const v = query.get(k);
    if (v !== null && v !== '') f[k] = v;
  }
  for (const k of ['since', 'until']) {
    if (f[k] !== undefined) {
      const t = new Date(f[k]);
      if (Number.isNaN(t.getTime())) throw problem('invalid-request', `?${k} must be an ISO date or time`);
      f[k] = t.toISOString();
    }
  }
  return f;
}

/**
 * Register the spend routes.
 * @param {{add: (method: string, pattern: string, handler: Function) => void}} router
 * @param {{config: object, spend?: ReturnType<typeof import('../../runner/spend.mjs').createSpend>}} deps
 */
export function register(router, deps) {
  const spend = () => {
    if (!deps.spend) throw problem('not-ready', 'the spend ledger is not open');
    return deps.spend;
  };

  router.add('GET', '/v1/spend', (_req, _res, ctx) => spend().report(filters(ctx.query)));

  router.add('GET', '/v1/spend/entries', (_req, _res, ctx) => {
    const raw = ctx.query.get('limit');
    const limit = raw === null ? 200 : Number.parseInt(raw, 10);
    if (!Number.isInteger(limit) || limit < 1 || limit > 10_000)
      throw problem('invalid-request', '?limit must be 1..10000');
    return { entries: spend().entries({ ...filters(ctx.query), limit }) };
  });

  router.add('POST', '/v1/spend', async (_req, _res, ctx) => {
    const body = await ctx.readJson(deps.config.maxJsonBytes);
    return { status: 201, body: await spend().record(body) };
  });

  router.add('GET', '/v1/spend/budgets', () => ({ budgets: spend().report().budgets }));

  router.add('PUT', '/v1/spend/budgets', async (_req, _res, ctx) => {
    const body = await ctx.readJson(deps.config.maxJsonBytes);
    if (!body || typeof body !== 'object' || !Array.isArray(body.budgets)) {
      throw problem('invalid-request', 'body must be {"budgets": [...]}');
    }
    await spend().setBudgets(body.budgets);
    return { budgets: spend().report().budgets };
  });

  router.add('GET', '/v1/prices', async () => ({ prices: await listPrices(deps.config.pricesDirs) }));
}
