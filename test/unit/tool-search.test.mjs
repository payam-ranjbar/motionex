// Tool search over the real catalogue: the words an agent would type find the tool that does the job.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../src/lib/config.mjs';
import { searchTools, wordsOf } from '../../src/lib/tool-search.mjs';
import { loadRegistry } from '../../src/registry/registry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('wordsOf splits names and drops filler', () => {
  assert.deepEqual(wordsOf('How do I cut the green-screen background of image.cutout?'), [
    'cut',
    'green',
    'screen',
    'background',
    'image',
    'cutout',
  ]);
});

test('searchTools finds the built-in tool for a plain description of the job', async () => {
  const config = loadConfig({ ...process.env, MX_EXTENSIONS_DIR: '', MX_TOOLS_DIRS: '' });
  const registry = await loadRegistry({ dirs: [{ path: path.join(ROOT, 'tools'), origin: 'builtin' }], config });
  const tools = registry.list();
  const top = (q, n = 3) =>
    searchTools(tools, q)
      .slice(0, n)
      .map((h) => h.tool.name);
  assert.ok(top('remove green screen background and split sprites').includes('image.cutout'));
  assert.ok(top('still frozen picture motion on the beat').includes('media.motion'));
  assert.ok(top('contact sheet of frames').includes('image.contact-sheet'));
  assert.ok(top('mix music and voice with ducking').includes('audio.mix'));
  assert.ok(top('loudness LUFS true peak').includes('audio.loudness'));
  assert.deepEqual(searchTools(tools, 'zzzqqq'), []);
  assert.deepEqual(searchTools(tools, 'the of'), []);
  const hit = searchTools(tools, 'cutout zzzqqq')[0];
  assert.equal(hit.tool.name, 'image.cutout');
  assert.deepEqual(hit.matched, ['cutout']);
});
