// GET /v1/tools?q= and ?loose=1, and the gap log, over HTTP.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../src/lib/config.mjs';
import { scaffoldTool } from '../../src/lib/tool-scaffold.mjs';
import { loadRegistry } from '../../src/registry/registry.mjs';
import { createRouter } from '../../src/server/router.mjs';
import { register as registerGaps } from '../../src/server/routes/gaps.mjs';
import { register as registerTools } from '../../src/server/routes/tools.mjs';
import { writeFixture } from '../helpers/fixtures.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE_TOOLS = path.join(REPO, 'test', 'fixtures', 'tools');

async function withServer(fn) {
  const ws = await mkTmp('mx-tools-gaps-');
  await scaffoldTool({ dir: path.join(ws, 'tools'), name: 'text.measure', title: 'Measure a text file' });
  await writeFixture(ws, 'tools/mkmix.py', { text: 'print("a helper")' });
  await writeFixture(ws, 'tools/old/strips.mjs', { text: '// a helper' });
  await writeFixture(ws, 'tools/README.md', { text: 'notes' });
  await writeFixture(ws, 'projects/film-a/tools/cut.py', { text: 'print("a helper")' });
  const config = loadConfig({ ...process.env, MX_WORKSPACE: ws, MX_TOOLS_DIRS: FIXTURE_TOOLS, MX_EXTENSIONS_DIR: '' });
  const registry = await loadRegistry({ config });
  const deps = { config, registry };
  const router = createRouter();
  registerTools(router, deps);
  registerGaps(router, deps);
  const server = http.createServer((req, res) => {
    router
      .handle(req, res, { requestId: 'req', deps })
      .then((handled) => {
        if (!handled) {
          res.writeHead(404);
          res.end();
        }
      })
      .catch(() => res.destroy());
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await rmTmp(ws);
  }
}

test('tools: search by words, the origin of a workspace tool, and loose scripts', async () => {
  await withServer(async (base) => {
    const found = await (await fetch(`${base}/v1/tools?q=${encodeURIComponent('measure text file')}`)).json();
    assert.equal(found.tools[0].name, 'text.measure');
    assert.equal(found.tools[0].origin, 'workspace');
    assert.equal(found.tools[0].input_schema, undefined);
    assert.deepEqual(found.tools[0].matched, ['measure', 'text', 'file']);
    assert.deepEqual((await (await fetch(`${base}/v1/tools?q=zzzqqq`)).json()).tools, []);

    const all = await (await fetch(`${base}/v1/tools?brief=1&loose=1`)).json();
    assert.deepEqual(all.loose, ['projects/film-a/tools/cut.py', 'tools/mkmix.py', 'tools/old/strips.mjs']);
    assert.ok(all.tools.some((t) => t.name === 'fake.echo'));
    assert.equal((await (await fetch(`${base}/v1/tools`)).json()).loose, undefined);
  });
});

test('gaps: notes are kept and read back newest first; a bad note is refused', async () => {
  await withServer(async (base) => {
    const post = (body) =>
      fetch(`${base}/v1/gaps`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    assert.deepEqual((await (await fetch(`${base}/v1/gaps`)).json()).gaps, []);
    const first = await post({
      need: 'trace an outline around a cut-out',
      tried: 'image.cutout, image.matte',
      project: 'film-a',
    });
    assert.equal(first.status, 201);
    await post({ need: 'second', wrote: 'tools/outline.py', by: 'agent' });
    const read = await (await fetch(`${base}/v1/gaps`)).json();
    assert.equal(read.total, 2);
    assert.deepEqual(
      read.gaps.map((g) => g.need),
      ['second', 'trace an outline around a cut-out'],
    );
    assert.equal(read.gaps[1].project, 'film-a');
    assert.match(read.gaps[0].at, /^\d{4}-\d\d-\d\dT/);
    assert.equal((await (await fetch(`${base}/v1/gaps?limit=1`)).json()).gaps.length, 1);
    const bad = await post({ tried: 'x', nope: 1 });
    assert.equal(bad.status, 422);
    assert.match(JSON.stringify((await bad.json()).errors), /say what was needed/);
  });
});
