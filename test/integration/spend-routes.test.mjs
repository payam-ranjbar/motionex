// The spend ledger through the real service: a paid video.generate job (ComfyUI provider, against a fake server)
// reserves through the job runner, settles, and shows in GET /v1/spend by project; a budget with no room fails the
// job with budget-exceeded before the provider is called; outside charges can be recorded.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../../src/lib/config.mjs';
import { runFfmpeg } from '../../src/lib/ffmpeg.mjs';
import { serve } from '../../src/server/main.mjs';
import { needs } from '../helpers/needs.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';

process.env.MX_VIDEO_POLL_MS = '20';

async function fakeComfy(mp4) {
  const state = { prompts: 0 };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const json = (b) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(b));
      };
      if (url.pathname === '/prompt') {
        state.prompts += 1;
        return json({ prompt_id: `p-${state.prompts}`, node_errors: {} });
      }
      const m = /^\/history\/(.+)$/.exec(url.pathname);
      if (m) {
        return json({
          [m[1]]: {
            outputs: { 9: { images: [{ filename: 'c.mp4', subfolder: '', type: 'output' }], animated: [true] } },
            status: { status_str: 'success', completed: true },
          },
        });
      }
      if (url.pathname === '/view') {
        res.writeHead(200, { 'content-type': 'video/mp4' });
        return res.end(mp4);
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

test(
  'spend: a paid job reserves and settles through the service; budgets stop the next one',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const ws = await mkTmp();
    const side = path.join(ws, '..', `${path.basename(ws)}-side`);
    await mkdir(path.join(side, 'secrets'), { recursive: true });
    await mkdir(path.join(side, 'prices'), { recursive: true });
    const src = path.join(side, 'c.mp4');
    await runFfmpeg([
      '-hide_banner',
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=64x36:rate=24:duration=1',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      src,
    ]);
    const comfy = await fakeComfy(await readFile(src));
    await writeFile(path.join(side, 'secrets', 'comfyui_url'), comfy.url);
    // A rented GPU: 0.1 USD per second of video.
    await writeFile(
      path.join(side, 'prices', 'comfyui.json'),
      JSON.stringify({ billing: 'api', unit: 'seconds', rules: [{ usd_per_unit: 0.1 }] }),
    );
    await mkdir(path.join(ws, 'wf'), { recursive: true });
    await writeFile(
      path.join(ws, 'wf', 'v.api.json'),
      JSON.stringify({ 6: { class_type: 'CLIPTextEncode', inputs: { text: '' } } }),
    );

    const config = loadConfig({
      ...process.env,
      MX_WORKSPACE: ws,
      MX_PORT: '0',
      MX_ALLOWED_HOSTS: '*',
      MX_ALLOWED_ORIGINS: '',
      MX_EXTENSIONS_DIR: '',
      MX_LOG_LEVEL: 'silent',
      MX_SECRETS_DIR: path.join(side, 'secrets'),
      MX_PRICES_DIRS: path.join(side, 'prices'),
    });
    const svc = await serve(config);
    t.after(async () => {
      await svc.close();
      await comfy.close();
      await rmTmp(ws);
      await rmTmp(side);
    });
    const base = `http://127.0.0.1:${svc.port}`;
    const call = async (method, route, body) => {
      const res = await fetch(base + route, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    const job = (seconds, project) =>
      call('POST', '/v1/jobs?wait=60', {
        tool: 'video.generate',
        project,
        cache: 'off',
        input: {
          provider: 'comfyui',
          prompt: 'a shot',
          workflow: 'wf/v.api.json',
          bind: { prompt: '6.inputs.text' },
          seconds,
        },
      });

    // No budget yet: refused before the server is called.
    const refused = await job(5, 'p1');
    assert.equal(refused.body.status, 'failed');
    assert.equal(refused.body.error.type, 'budget-exceeded');
    assert.match(refused.body.error.detail, /no budget covers project "p1", provider "comfyui"/);
    assert.equal(comfy.state.prompts, 0);

    const put = await call('PUT', '/v1/spend/budgets', { budgets: [{ id: 'p1', project: 'p1', limit_usd: 1 }] });
    assert.equal(put.status, 200);
    const ok = await job(5, 'p1');
    assert.equal(ok.body.status, 'succeeded', JSON.stringify(ok.body.error));
    assert.equal(ok.body.contract, 'video.generate');
    assert.equal(ok.body.result.cost.usd, 0.5);

    // 0.5 spent of 1: a 6 s shot (0.6) does not fit.
    const over = await job(6, 'p1');
    assert.equal(over.body.error.type, 'budget-exceeded');
    assert.match(over.body.error.detail, /budget "p1" \(1 USD\) has 0\.5 USD left/);
    assert.equal(comfy.state.prompts, 1);

    // An outside charge (a subscription image tool) joins the report.
    const rec = await call('POST', '/v1/spend', {
      provider: 'codex',
      billing: 'subscription',
      amount_usd: 0,
      units: 2,
      unit: 'images',
      project: 'p1',
    });
    assert.equal(rec.status, 201);

    const report = await call('GET', '/v1/spend?group=provider&project=p1');
    assert.equal(report.body.total_usd, 0.5);
    assert.deepEqual(
      report.body.groups.map((g) => [g.key, g.usd, g.calls]),
      [
        ['comfyui', 0.5, 1],
        ['codex', 0, 1],
      ],
    );
    assert.equal(report.body.budgets[0].left_usd, 0.5);
    const entries = await call('GET', '/v1/spend/entries?project=p1');
    assert.equal(entries.body.entries[1].job_id, ok.body.id);
    assert.equal(entries.body.entries[1].task_id, 'p-1');
    const prices = await call('GET', '/v1/prices');
    assert.equal(prices.body.prices.comfyui.billing, 'api', 'a later prices folder replaces the built-in table');
    assert.ok(prices.body.prices.kling.rules.length > 5);
  },
);
