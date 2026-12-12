// Flows over HTTP: steps run as jobs in the order their references ask for; `each`; failure and on_error; a tool
// the workspace wrote after the service started.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../src/lib/config.mjs';
import { scaffoldTool } from '../../src/lib/tool-scaffold.mjs';
import { loadRegistry } from '../../src/registry/registry.mjs';
import { createExecutor } from '../../src/runner/execute.mjs';
import { createFlows } from '../../src/runner/flows.mjs';
import { createPinStore } from '../../src/runner/pins.mjs';
import { Scheduler } from '../../src/runner/scheduler.mjs';
import { createJobService } from '../../src/runner/service.mjs';
import { JobStore } from '../../src/runner/store.mjs';
import { createRouter } from '../../src/server/router.mjs';
import { register } from '../../src/server/routes/flows.mjs';
import { writeFixture } from '../helpers/fixtures.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE_TOOLS = path.join(REPO, 'test', 'fixtures', 'tools');

async function withServer(fn) {
  const ws = await mkTmp('mx-flows-');
  const config = {
    ...loadConfig({ ...process.env, MX_WORKSPACE: ws, MX_TOOLS_DIRS: FIXTURE_TOOLS, MX_EXTENSIONS_DIR: '' }),
    killGraceMs: 1000,
  };
  const store = new JobStore({ stateDir: config.stateDir, workspace: config.workspace });
  await store.open();
  const registry = await loadRegistry({ config });
  const pins = createPinStore({
    stateDir: config.stateDir,
    workspace: config.workspace,
    store,
    blobDir: store.blobDir(),
  });
  await pins.open();
  const executor = createExecutor({ config });
  const scheduler = new Scheduler({ totalSlots: 4, limits: config.limits });
  const service = createJobService({ config, registry, store, pins, executor, scheduler });
  const flows = createFlows({ config, service });
  const deps = { config, store, service, registry, pins, flows };
  const router = createRouter();
  register(router, deps);
  const server = http.createServer((req, res) => {
    router
      .handle(req, res, { requestId: 'req-flows', deps })
      .then((handled) => {
        if (handled) return;
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'not-found' }));
      })
      .catch(() => res.destroy());
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn({ base, ws, service, flows });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await flows.settle();
    await service.drain();
    await store.close();
    await rmTmp(ws);
  }
}

const post = async (url, body) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

test('a flow runs its steps as jobs, in reference order, with each and typed values', async () => {
  await withServer(async ({ base, service }) => {
    const flow = {
      name: 'demo',
      vars: { greeting: 'hello' },
      steps: [
        {
          id: 'last',
          tool: 'fake.echo',
          input: { message: '${first.result.message} ${many.results.1.message}', file: '${first/echo.json}' },
        },
        { id: 'first', tool: 'fake.echo', input: { message: '${vars.greeting}' } },
        { id: 'many', tool: 'fake.echo', each: ['x', 'y'], input: { message: '${item}-${index}' } },
      ],
    };
    const check = await post(`${base}/v1/flows/check`, flow);
    assert.equal(check.body.ok, true);
    assert.equal(check.body.order.at(-1), 'last');

    const { status, body: rec } = await post(`${base}/v1/flows?wait=30`, flow);
    assert.equal(status, 200, JSON.stringify(rec));
    assert.equal(rec.status, 'succeeded');
    const steps = Object.fromEntries(rec.steps.map((s) => [s.id, s]));
    assert.equal(steps.many.jobs.length, 2);
    assert.equal(steps.many.count, 2);
    const last = await service.get(steps.last.jobs[0]);
    assert.equal(last.result.message, 'hello y-1');
    assert.ok(last.result.file_bytes > 0);
    assert.match(last.note, /step last of flow flow_/);

    const got = await (await fetch(`${base}/v1/flows/${rec.id}`)).json();
    assert.equal(got.status, 'succeeded');
    assert.equal(got.flow.name, 'demo');
    const list = await (await fetch(`${base}/v1/flows`)).json();
    assert.equal(list.flows[0].id, rec.id);
    assert.equal(list.flows[0].flow, undefined);
    assert.equal((await fetch(`${base}/v1/flows/flow_nope12345`)).status, 404);
  });
});

test('a failed step stops the flow, or with on_error continue only what uses it', async () => {
  await withServer(async ({ base }) => {
    const steps = [
      { id: 'bad', tool: 'fake.cmd', input: { message: 'x', fail: true } },
      { id: 'uses', tool: 'fake.echo', input: { message: '${bad.result.message}' } },
      { id: 'other', tool: 'fake.echo', after: ['uses'], input: { message: 'never' } },
      { id: 'free', tool: 'fake.echo', input: { message: 'free', delay_ms: 300 } },
    ];
    const stop = (await post(`${base}/v1/flows?wait=30`, { steps })).body;
    assert.equal(stop.status, 'failed');
    assert.match(stop.error, /^bad \(fake\.cmd\)/);
    const s1 = Object.fromEntries(stop.steps.map((s) => [s.id, s.status]));
    assert.equal(s1.bad, 'failed');
    assert.equal(s1.uses, 'skipped');
    assert.equal(s1.other, 'skipped');

    const go = (await post(`${base}/v1/flows?wait=30`, { on_error: 'continue', steps })).body;
    assert.equal(go.status, 'failed');
    const s2 = Object.fromEntries(go.steps.map((s) => [s.id, s.status]));
    assert.deepEqual(s2, { bad: 'failed', uses: 'skipped', other: 'skipped', free: 'succeeded' });

    // an input the tool refuses fails that step with the field errors
    const wrong = (
      await post(`${base}/v1/flows?wait=30`, { steps: [{ id: 'a', tool: 'fake.echo', input: { nope: 1 } }] })
    ).body;
    assert.equal(wrong.status, 'failed');
    assert.ok(wrong.steps[0].errors?.length, JSON.stringify(wrong.steps[0]));

    const invalid = await post(`${base}/v1/flows`, { steps: [{ id: 'a', tool: 'fake.echo', input: { m: '${zzz}' } }] });
    assert.equal(invalid.status, 422);
    assert.match(JSON.stringify(invalid.body.errors), /no step \\"zzz\\"/);
  });
});

test('a tool the workspace writes after the service started runs in a flow, and its edits are picked up', async () => {
  await withServer(async ({ base, ws, service }) => {
    await scaffoldTool({ dir: path.join(ws, 'tools'), name: 'text.measure' });
    await writeFixture(ws, 'a.txt', { text: 'hello!' });
    const flow = { steps: [{ id: 'm', tool: 'text.measure', input: { file: 'a.txt', note: 'n' } }] };
    const rec = (await post(`${base}/v1/flows?wait=30`, flow)).body;
    assert.equal(rec.status, 'succeeded', JSON.stringify(rec.steps));
    assert.deepEqual((await service.get(rec.steps[0].jobs[0])).result, { bytes: 6, note: 'n' });

    // edit the handler: the next run is not a cache hit and runs the new code
    const { readFile, writeFile } = await import('node:fs/promises');
    const file = path.join(ws, 'tools', 'text.measure', 'handler.mjs');
    await writeFile(file, (await readFile(file, 'utf8')).replace('bytes: size,', 'bytes: size * 2,'), 'utf8');
    const again = (await post(`${base}/v1/flows?wait=30`, flow)).body;
    const job = await service.get(again.steps[0].jobs[0]);
    assert.equal(job.cached_from ?? null, null);
    assert.deepEqual(job.result, { bytes: 12, note: 'n' });
  });
});
