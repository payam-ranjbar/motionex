// Tools a workspace keeps for itself: scaffolded by `mx tool new`, found in <workspace>/tools and
// projects/<id>/tools, run like any other tool.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { scaffoldTool } from '../../src/lib/tool-scaffold.mjs';
import { loadRegistry } from '../../src/registry/registry.mjs';
import { writeFixture } from '../helpers/fixtures.mjs';
import { needs } from '../helpers/needs.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';
import { runTool, testConfig } from '../helpers/tool-harness.mjs';

test('a scaffolded node tool in the workspace is found and runs', async () => {
  const ws = await mkTmp();
  try {
    const made = await scaffoldTool({ dir: path.join(ws, 'tools'), name: 'text.measure', title: 'Measure' });
    assert.deepEqual(made.files, ['tool.json', 'handler.mjs']);
    await writeFixture(ws, 'tools/loose-script.py', { text: 'print("not a tool: no folder, no tool.json")' });
    await writeFixture(ws, 'a.txt', { text: 'hello!' });

    const registry = await loadRegistry({ config: testConfig(ws) });
    assert.equal(registry.get('text.measure').origin, 'workspace');
    assert.deepEqual(registry.invalid(), []);

    const { result, outputs } = await runTool('text.measure', { file: 'a.txt', note: 'n' }, { workspace: ws });
    assert.deepEqual(result, { bytes: 6, note: 'n' });
    assert.deepEqual(
      outputs.map((o) => o.name),
      ['info.json'],
    );
    await assert.rejects(scaffoldTool({ dir: path.join(ws, 'tools'), name: 'text.measure' }), { code: 'exists' });
    await assert.rejects(scaffoldTool({ dir: path.join(ws, 'tools'), name: 'Measure' }), { code: 'bad-name' });
  } finally {
    await rmTmp(ws);
  }
});

test('a scaffolded python tool runs', needs('python'), async () => {
  const ws = await mkTmp();
  try {
    await scaffoldTool({ dir: path.join(ws, 'tools'), name: 'text.size', lang: 'python' });
    await writeFixture(ws, 'a.txt', { text: 'hello' });
    const { result } = await runTool('text.size', { file: 'a.txt' }, { workspace: ws });
    assert.deepEqual(result, { bytes: 5, note: null });
  } finally {
    await rmTmp(ws);
  }
});

test('project tools are found; a built-in name is not replaced; refresh reads an edited tool again', async () => {
  const ws = await mkTmp();
  try {
    await scaffoldTool({ dir: path.join(ws, 'projects', 'film-a', 'tools'), name: 'film.check' });
    await scaffoldTool({ dir: path.join(ws, 'projects', '_template', 'tools'), name: 'film.skipped' });
    await scaffoldTool({ dir: path.join(ws, 'tools'), name: 'audio.mix' });
    const config = testConfig(ws);
    const registry = await loadRegistry({ config });
    assert.equal(registry.get('film.check').origin, 'project');
    assert.equal(registry.get('film.skipped'), undefined);
    assert.equal(registry.get('audio.mix').origin, 'builtin');
    assert.ok(registry.invalid().some((i) => /already exists/.test(i.errors.join(' '))));

    const before = registry.get('film.check');
    const file = path.join(before.dir, 'tool.json');
    const manifest = JSON.parse(await readFile(file, 'utf8'));
    manifest.version = '0.2.0';
    await writeFile(file, JSON.stringify(manifest), 'utf8');
    const after = await registry.refresh('film.check');
    assert.equal(after.manifest.version, '0.2.0');
    assert.notEqual(after.toolHash, before.toolHash);
    assert.equal(await registry.refresh('audio.mix'), registry.get('audio.mix'));
    assert.equal(await registry.refresh('no.such'), null);
    await writeFile(file, '{', 'utf8');
    await assert.rejects(registry.refresh('film.check'), /not valid JSON/);

    // MX_WORKSPACE_TOOLS="" turns the workspace's tools off
    const off = await loadRegistry({ config: testConfig(ws, { MX_WORKSPACE_TOOLS: '' }) });
    assert.equal(off.get('film.check'), undefined);
  } finally {
    await rmTmp(ws);
  }
});
