// Human preview routes: the same workspace files and bundled browser libs the capture server serves, so a
// person can open http://127.0.0.1:8095/w/films/a/scene.html in a normal browser.
//   GET /w/<workspace path>[?mx_inject=<path>|<path>][&mx_globals=NAME:<path>,NAME2:<path>][&mx_vars=<base64url JSON>]
//   GET /_mx/lib/<prefix>/<path>
// HTML pages compose the query fragments and JSON globals; everything else is streamed as-is.
import { readFile } from 'node:fs/promises';
import { toWorkspacePath } from '../../lib/paths.mjs';
import { problem } from '../../lib/problem.mjs';
import { composeHtml, queryComposition } from '../../lib/static.mjs';
import { streamFile } from '../router.mjs';

const NO_STORE = { 'Cache-Control': 'no-store' };

/** Resolve a workspace-relative POSIX ref, or throw a 404 for the preview. */
function workspacePath(workspace, rel, what) {
  try {
    return toWorkspacePath(workspace, rel);
  } catch {
    throw problem('not-found', `${what} "${rel}" is not a workspace file`);
  }
}

/**
 * Register the preview routes.
 * @param {{add: (method: string, pattern: string, handler: Function) => void}} router the service router
 * @param {{config: import('../../runner/types.mjs').Config}} deps service dependencies (`config.libDirs` maps
 *   URL prefix -> absolute lib folder)
 */
export function register(router, deps) {
  const config = deps.config;

  router.add('GET', '/w/*path', async (req, res, ctx) => {
    const rel = ctx.params.path;
    const abs = workspacePath(config.workspace, rel, 'path');
    if (/\.html?$/i.test(rel)) {
      let asked;
      try {
        asked = await queryComposition(config.workspace, ctx.query);
      } catch (e) {
        throw problem(e.status === 404 ? 'not-found' : 'invalid-request', e.message);
      }
      if (asked) {
        let html;
        try {
          html = await readFile(abs, 'utf8');
        } catch {
          throw problem('not-found', `page "${rel}" cannot be read`);
        }
        return {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', ...NO_STORE },
          body: composeHtml(html, asked),
        };
      }
    }
    await streamFile(req, res, abs, { headers: NO_STORE });
  });

  router.add('GET', '/_mx/lib/*path', async (req, res, ctx) => {
    const rest = ctx.params.path;
    const slash = rest.indexOf('/');
    if (slash <= 0) throw problem('not-found', 'a lib prefix is required: /_mx/lib/<prefix>/<path>');
    const prefix = rest.slice(0, slash);
    const dir = config.libDirs?.[prefix];
    if (!dir) throw problem('not-found', `no lib directory is served as "${prefix}"`);
    const abs = workspacePath(dir, rest.slice(slash + 1), 'lib path');
    await streamFile(req, res, abs, { headers: NO_STORE });
  });
}
