// Tool routes: the catalogue, one tool's manifest, and a reload of the tool folders.
//   GET  /v1/tools?brief=1&invalid=1&loose=1
//   GET  /v1/tools?q=<words>        the tools that match the words, best first (brief, with score and matched)
//   GET  /v1/tools/:name
//   POST /v1/tools/reload
import { problem } from '../../lib/problem.mjs';
import { searchTools } from '../../lib/tool-search.mjs';

/** Fields dropped by `?brief=1`: the payload is a menu, not the whole schema. */
const BRIEF_OMIT = new Set(['input_schema', 'output_schema', 'examples', 'description']);

/** True for `?flag=1` (and true/yes/on); false when absent, empty, 0 or false. */
function flag(value) {
  return value !== null && ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

/** A tool entry without its schemas and examples. */
function brief(info) {
  return Object.fromEntries(Object.entries(info ?? {}).filter(([key]) => !BRIEF_OMIT.has(key)));
}

/**
 * Register the tool routes.
 * @param {{add: (method: string, pattern: string, handler: Function) => void}} router
 * @param {{registry: object}} deps
 */
export function register(router, deps) {
  router.add('GET', '/v1/tools', (_req, _res, ctx) => {
    const q = ctx.query.get('q');
    if (q !== null && q.trim() !== '') {
      const hits = searchTools(deps.registry.list(), q);
      return { query: q, tools: hits.map((h) => ({ ...brief(h.tool), score: h.score, matched: h.matched })) };
    }
    const isBrief = flag(ctx.query.get('brief'));
    const tools = deps.registry.list().map((info) => (isBrief ? brief(info) : info));
    const body = { tools };
    if (flag(ctx.query.get('invalid'))) body.invalid = deps.registry.invalid();
    // scripts in the workspace's tools folders that are not tools: candidates for `mx tool new`
    if (flag(ctx.query.get('loose')) && typeof deps.registry.loose === 'function') body.loose = deps.registry.loose();
    return body;
  });

  router.add('GET', '/v1/tools/:name', (_req, _res, ctx) => {
    const name = ctx.params.name;
    const info = deps.registry.info(name);
    if (!info) throw problem('unknown-tool', `no tool named ${JSON.stringify(name)}`);
    return info;
  });

  router.add('POST', '/v1/tools/reload', async () => await deps.registry.reload());
}
