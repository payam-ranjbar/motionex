// The gap log: a note left when no tool did what was needed, so the missing pieces are a list someone can read
// instead of a helper script nobody knows about. One line per note in <stateDir>/gaps.jsonl.
//   POST /v1/gaps               {need, tried?, wrote?, project?, by?}
//   GET  /v1/gaps?limit=<n>     newest first
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { problem } from '../../lib/problem.mjs';

const FIELDS = { need: 2000, tried: 2000, wrote: 500, project: 200, by: 200 };

/**
 * Register the `/v1/gaps` routes.
 * @param {{add: (method: string, pattern: string, handler: Function) => void}} router
 * @param {{config: import('../../runner/types.mjs').Config}} deps
 */
export function register(router, deps) {
  const file = path.join(deps.config.stateDir, 'gaps.jsonl');

  router.add('POST', '/v1/gaps', async (_req, _res, ctx) => {
    const body = await ctx.readJson(deps.config.maxJsonBytes);
    const errors = [];
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw problem('invalid-request', 'the body must be a JSON object {need, tried?, wrote?, project?, by?}');
    }
    for (const key of Object.keys(body))
      if (!(key in FIELDS)) errors.push({ field: `/${key}`, message: 'is not a known field' });
    for (const [key, max] of Object.entries(FIELDS)) {
      const v = body[key];
      if (v === undefined) continue;
      if (typeof v !== 'string' || v.trim() === '') errors.push({ field: `/${key}`, message: 'must be text' });
      else if (v.length > max) errors.push({ field: `/${key}`, message: `at most ${max} characters` });
    }
    if (body.need === undefined) errors.push({ field: '/need', message: 'say what was needed' });
    if (errors.length) throw problem('invalid-request', 'the note is not valid', { errors });
    const note = {
      at: new Date().toISOString(),
      ...Object.fromEntries(
        Object.keys(FIELDS)
          .filter((k) => body[k] !== undefined)
          .map((k) => [k, body[k].trim()]),
      ),
    };
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify(note)}\n`, 'utf8');
    return { status: 201, body: note };
  });

  router.add('GET', '/v1/gaps', async (_req, _res, ctx) => {
    const raw = ctx.query.get('limit');
    const limit = raw === null ? 100 : Number(raw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw problem('invalid-request', '?limit must be an integer between 1 and 1000');
    }
    let text = '';
    try {
      text = await readFile(file, 'utf8');
    } catch {
      // no notes yet
    }
    const gaps = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        gaps.push(JSON.parse(line));
      } catch {
        // a damaged line is skipped
      }
    }
    return { total: gaps.length, gaps: gaps.reverse().slice(0, limit) };
  });
}
