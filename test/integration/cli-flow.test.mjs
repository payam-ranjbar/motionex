// `mx tool new` (offline) and `mx flow` against a stub service: arguments, --var, the wait loop, exit codes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = path.join(ROOT, 'bin', 'mx.mjs');
const seen = { posts: [], gets: 0 };
let server;
let base;
let ws;

const record = (status) => ({
  id: 'flow_abc12345',
  name: 'demo',
  status,
  error: status === 'failed' ? 'b (fake.fail): boom' : null,
  steps: [
    { id: 'a', tool: 'fake.echo', status: 'succeeded', count: 1, done: 1, jobs: ['job_1'], cached: true, error: null },
    { id: 'b', tool: 'fake.fail', status, count: 2, done: 1, jobs: ['job_2', 'job_3'], cached: false, error: null },
  ],
});

before(async () => {
  ws = await mkTmp('mx-cli-flow-');
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const url = new URL(req.url, 'http://x');
    const send = (status, value) => {
      const body = JSON.stringify(value);
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
      res.end(body);
    };
    if (req.method === 'POST' && url.pathname === '/v1/flows') {
      const doc = JSON.parse(Buffer.concat(chunks).toString());
      seen.posts.push(doc);
      return send(202, record('running'));
    }
    if (req.method === 'POST' && url.pathname === '/v1/flows/check') {
      const doc = JSON.parse(Buffer.concat(chunks).toString());
      return send(
        200,
        doc.steps.length
          ? { ok: true, errors: [], steps: [{ id: 'a', tool: 'fake.echo', after: [] }], order: ['a'] }
          : { ok: false, errors: [{ field: '/steps', message: 'empty' }], steps: [], order: [] },
      );
    }
    if (req.method === 'GET' && url.pathname === '/v1/flows/flow_abc12345') {
      seen.gets++;
      return send(200, record(seen.fail ? 'failed' : 'succeeded'));
    }
    if (req.method === 'GET' && url.pathname === '/v1/flows')
      return send(200, { flows: [{ ...record('succeeded'), created_at: '2030-01-01T00:00:00Z' }] });
    send(404, { type: 'urn:motionex:problem:not-found', title: 'Not found', status: 404 });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rmTmp(ws);
});

function cli(args, opts = {}) {
  const env = { ...process.env, MX_URL: base };
  delete env.MX_API_TOKEN_FILE;
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd: opts.cwd ?? ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => {
    stdout += d;
  });
  child.stderr.on('data', (d) => {
    stderr += d;
  });
  return new Promise((resolve) => child.on('close', (status) => resolve({ status, stdout, stderr })));
}

test('flow run --wait sends the document with --var values and follows it to the end', async () => {
  const file = path.join(ws, 'flow.json');
  await writeFile(file, JSON.stringify({ vars: { bpm: 100 }, steps: [{ id: 'a', tool: 'fake.echo', input: {} }] }));
  seen.fail = false;
  const r = await cli(['flow', 'run', file, '--wait', '--var', 'bpm=128', '--var', 'title=The End']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(seen.posts.at(-1).vars, { bpm: 128, title: 'The End' });
  assert.match(r.stdout, /flow_abc12345 {2}succeeded {2}demo/);
  assert.match(r.stdout, /succeeded a +fake\.echo {2}\(cached\)/);
  assert.match(r.stdout, /job_3/);

  // without --wait a running flow exits 3
  assert.equal((await cli(['flow', 'run', file])).status, 3);

  seen.fail = true;
  const failed = await cli(['flow', 'flow_abc12345']);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /b \(fake\.fail\): boom/);
});

test('flow check, flows, and usage errors', async () => {
  const good = path.join(ws, 'good.json');
  const empty = path.join(ws, 'empty.json');
  await writeFile(good, JSON.stringify({ steps: [{ id: 'a', tool: 'fake.echo' }] }));
  await writeFile(empty, JSON.stringify({ steps: [] }));
  const ok = await cli(['flow', 'check', good]);
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /^a +fake\.echo/);
  const bad = await cli(['flow', 'check', empty]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /\/steps: empty/);
  assert.match((await cli(['flows'])).stdout, /flow_abc12345 {2}succeeded/);
  assert.equal((await cli(['flow'])).status, 64);
  assert.equal((await cli(['flow', 'run', good, '--var', 'novalue'])).status, 64);
});

test('tool new writes a tool that validate-tools accepts', async () => {
  const made = await cli(['tool', 'new', 'text.count', '--in', path.join(ws, 'tools')]);
  assert.equal(made.status, 0, made.stderr);
  assert.match(made.stdout, /wrote .*tool\.json/);
  const py = await cli([
    'tool',
    'new',
    'text.size',
    '--in',
    path.join(ws, 'tools'),
    '--lang',
    'python',
    '--title',
    'Size',
  ]);
  assert.equal(py.status, 0, py.stderr);
  const check = await cli(['validate-tools', path.join(ws, 'tools')]);
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /OK text\.count/);
  assert.match(check.stdout, /OK text\.size/);
  assert.equal((await cli(['tool', 'new', 'text.count', '--in', path.join(ws, 'tools')])).status, 64);
  assert.equal((await cli(['tool', 'new', 'NoDot'])).status, 64);
  assert.equal((await cli(['tool', 'new', 'a.b', '--lang', 'ruby', '--in', path.join(ws, 'tools')])).status, 64);
});
