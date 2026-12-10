// video.minimax, video.kling, video.seedance, video.openrouter against local fakes of their APIs (shapes from the
// vendors' docs, 2026-11): the request each sends, auth, polling, download, and the ledger in every outcome.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { runFfmpeg } from '../../src/lib/ffmpeg.mjs';
import { createSpend } from '../../src/runner/spend.mjs';
import { needs } from '../helpers/needs.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';
import { runTool, testConfig } from '../helpers/tool-harness.mjs';

process.env.MX_VIDEO_BACKOFF_MS = '10';
process.env.MX_VIDEO_POLL_MS = '20';
const CANARY = 'key_canary_DO_NOT_LEAK_77';

let mp4;
async function clip(dir) {
  if (!mp4) {
    const f = path.join(dir, 'src.mp4');
    await runFfmpeg([
      '-hide_banner',
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=64x36:rate=24:duration=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      f,
    ]);
    mp4 = await readFile(f);
  }
  return mp4;
}

/**
 * A fake API. `routes(req, body, state)` returns [status, json] or {video: true} to send the MP4.
 * Every request is recorded with its auth header.
 */
async function fake(routes) {
  const state = { requests: [], polls: 0 };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const body = raw && req.headers['content-type']?.includes('json') ? JSON.parse(raw) : null;
      const url = new URL(req.url, 'http://x');
      state.requests.push({
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        auth: req.headers.authorization ?? null,
        body,
      });
      const out = routes(
        { method: req.method, path: url.pathname, query: url.searchParams, base: state.base },
        body,
        state,
      );
      if (out?.video) {
        res.writeHead(200, { 'content-type': 'video/mp4' });
        return res.end(mp4);
      }
      const [status, json] = out ?? [404, { error: 'no route' }];
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  state.base = `http://127.0.0.1:${server.address().port}`;
  return { state, url: state.base, close: () => new Promise((r) => server.close(r)) };
}

/** A workspace with a key file, a still, a budget and the fake's URL in the env. */
async function setup(t, { secret, urlEnv, urlSuffix = '', routes, budget = 5 }) {
  const ws = await mkTmp();
  const secrets = path.join(ws, '..', `${path.basename(ws)}-s`);
  await mkdir(secrets, { recursive: true });
  await clip(secrets);
  const api = await fake(routes);
  await writeFile(path.join(secrets, secret), `${CANARY}\n`);
  await writeFile(path.join(ws, 'still.png'), Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
  const config = testConfig(ws, { MX_SECRETS_DIR: secrets, [urlEnv]: api.url + urlSuffix });
  const spend = createSpend({ stateDir: config.stateDir });
  await spend.open();
  if (budget !== null) await spend.setBudgets([{ id: 'ws', limit_usd: budget }]);
  t.after(async () => {
    await api.close();
    await rmTmp(ws);
    await rmTmp(secrets);
  });
  const run = (tool, input) => runTool(tool, input, { workspace: ws, config, spend, project: 'p1' });
  return { api, spend, run };
}

const noLeak = (...things) => {
  for (const x of things) assert.ok(!JSON.stringify(x ?? '').includes(CANARY), 'the key never appears');
};

// ---------------------------------------------------------------- MiniMax
const minimaxRoutes =
  (opts = {}) =>
  (req, _body, st) => {
    if (req.method === 'POST' && req.path === '/v2/video_generation') {
      if (opts.refuse) return [422, { error: { type: 'invalid_request', code: 1026, message: 'sensitive content' } }];
      return [200, { task_id: 'mm-1' }];
    }
    if (req.path === '/v2/query/video_generation/mm-1') {
      st.polls += 1;
      if (st.polls < 2) return [200, { task: { task_id: 'mm-1', status: 'running' } }];
      if (opts.fail)
        return [
          200,
          { task: { task_id: 'mm-1', status: 'failed', error: { code: 1026, message: 'output moderated' } } },
        ];
      return [
        200,
        {
          task: {
            task_id: 'mm-1',
            status: 'succeeded',
            content: { url: `${req.base}/files/mm-1.mp4` },
            usage: { output_seconds: 6 },
          },
        },
      ];
    }
    if (req.path === '/files/mm-1.mp4') return { video: true };
  };

test(
  'video.minimax: v2 request, polling, download, cost = output seconds x rate',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { api, spend, run } = await setup(t, {
      secret: 'minimax_api_key',
      urlEnv: 'MX_MINIMAX_URL',
      routes: minimaxRoutes(),
    });
    const { result, log } = await run('video.minimax', {
      prompt: 'Rain on a neon street',
      style: 'anamorphic',
      camera: ['tracking'],
      negative_prompt: 'text',
      image: 'still.png',
      aspect: '9:16',
      seconds: 6,
      audio: false,
    });
    const create = api.state.requests.find((r) => r.method === 'POST');
    assert.equal(create.auth, `Bearer ${CANARY}`);
    assert.equal(create.body.model, 'MiniMax-H3');
    assert.equal(create.body.resolution, '768P');
    assert.equal(create.body.duration, 6);
    assert.equal(create.body.ratio, 'adaptive', 'an image sets the shape');
    assert.equal(create.body.generate_audio, false);
    assert.equal(
      create.body.content[0].text,
      'Rain on a neon street\nStyle: anamorphic\nCamera: a tracking shot follows the subject.\nAvoid: text',
    );
    assert.equal(create.body.content[1].role, 'first_frame');
    assert.match(create.body.content[1].image_url.url, /^data:image\/png;base64,/);
    const dl = api.state.requests.find((r) => r.path === '/files/mm-1.mp4');
    assert.equal(dl.auth, null, 'the key is not sent to the download URL');
    assert.deepEqual(result.cost, { usd: 0.48, estimated: true, credits: null, charged: true });
    assert.ok(result.warnings.some((w) => /aspect/.test(w)) && result.warnings.some((w) => /negative/.test(w)));
    const [e] = spend.entries();
    assert.deepEqual(
      [e.provider, e.model, e.amount_usd, e.units, e.task_id, e.project],
      ['minimax', 'MiniMax-H3', 0.48, 6, 'mm-1', 'p1'],
    );
    noLeak(result, log);
  },
);

test(
  'video.minimax: a refusal at creation and a failed task are released, not charged',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const a = await setup(t, {
      secret: 'minimax_api_key',
      urlEnv: 'MX_MINIMAX_URL',
      routes: minimaxRoutes({ refuse: true }),
    });
    await assert.rejects(
      () => a.run('video.minimax', { prompt: 'x', seconds: 6 }),
      (e) => e.type === 'provider-error' && /1026/.test(e.message),
    );
    assert.equal(a.spend.report().total_usd, 0);
    const b = await setup(t, {
      secret: 'minimax_api_key',
      urlEnv: 'MX_MINIMAX_URL',
      routes: minimaxRoutes({ fail: true }),
    });
    await assert.rejects(() => b.run('video.minimax', { prompt: 'x', seconds: 6 }), /output moderated/);
    assert.equal(b.spend.report().total_usd, 0);
    assert.equal(b.spend.report().reserved_usd, 0);
  },
);

test(
  'video.minimax: lengths outside the model range and budgets stop the call before any request',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { api, run } = await setup(t, {
      secret: 'minimax_api_key',
      urlEnv: 'MX_MINIMAX_URL',
      routes: minimaxRoutes(),
      budget: 0.3,
    });
    await assert.rejects(() => run('video.minimax', { prompt: 'x', seconds: 20 }), /4 to 15 seconds/);
    await assert.rejects(
      () => run('video.minimax', { prompt: 'x', seconds: 6 }),
      (e) => e.type === 'budget-exceeded' && /0\.48 USD/.test(e.message),
    );
    await assert.rejects(
      () => run('video.minimax', { prompt: 'x', seconds: 6, max_usd: 0.2 }),
      /more than max_usd 0\.2/,
    );
    assert.equal(api.state.requests.length, 0);
  },
);

// ---------------------------------------------------------------- Kling
test(
  'video.kling: model in the path, contents for frames, billing settles the ledger exactly',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { api, spend, run } = await setup(t, {
      secret: 'kling_api_key',
      urlEnv: 'MX_KLING_URL',
      routes: (req, _b, st) => {
        if (req.method === 'POST' && req.path === '/image-to-video/kling-v3')
          return [200, { code: 0, data: { id: 'kl-9', status: 'submitted' } }];
        if (req.path === '/tasks' && req.query.get('task_ids') === 'kl-9') {
          st.polls += 1;
          if (st.polls < 2) return [200, { data: [{ id: 'kl-9', status: 'processing' }] }];
          return [
            200,
            {
              data: [
                {
                  id: 'kl-9',
                  status: 'succeeded',
                  outputs: [{ type: 'video', url: `${req.base}/v/kl-9.mp4`, duration: 5 }],
                  billing: [{ charge_type: 'cash', amount: 0.42, currency: 'USD' }],
                },
              ],
            },
          ];
        }
        if (req.path === '/v/kl-9.mp4') return { video: true };
      },
    });
    const { result, log } = await run('video.kling', {
      prompt: 'The door opens',
      image: 'still.png',
      end_image: 'still.png',
      seconds: 5,
      camera: ['push-in'],
      aspect: '16:9',
    });
    const create = api.state.requests.find((r) => r.method === 'POST');
    assert.equal(create.auth, `Bearer ${CANARY}`);
    assert.deepEqual(
      create.body.contents.map((c) => c.type),
      ['first_frame', 'last_frame'],
    );
    assert.deepEqual(create.body.settings, { duration: 5, resolution: '720p' }, 'no aspect with an image');
    assert.match(create.body.options.external_task_id, /^job_/);
    assert.deepEqual(result.cost, { usd: 0.42, estimated: false, credits: null, charged: true });
    const [e] = spend.entries();
    assert.deepEqual([e.amount_usd, e.estimated, e.task_id], [0.42, false, 'kl-9']);
    noLeak(result, log);
  },
);

test(
  'video.kling: 2.x takes 5 or 10 seconds; an end frame needs a first frame',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { api, run } = await setup(t, { secret: 'kling_api_key', urlEnv: 'MX_KLING_URL', routes: () => [500, {}] });
    await assert.rejects(() => run('video.kling', { prompt: 'x', model: 'kling-v2-6', seconds: 7 }), /5 or 10 seconds/);
    await assert.rejects(() => run('video.kling', { prompt: 'x', end_image: 'still.png' }), /needs a first frame/);
    assert.equal(api.state.requests.length, 0);
  },
);

test(
  'video.kling: a 5xx at creation may have started a task, so it stays counted',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { api, spend, run } = await setup(t, {
      secret: 'kling_api_key',
      urlEnv: 'MX_KLING_URL',
      routes: () => [503, { message: 'busy' }],
    });
    await assert.rejects(() => run('video.kling', { prompt: 'x', seconds: 5 }), /503/);
    assert.equal(api.state.requests.length, 1, 'a create is not retried on 5xx (it could pay twice)');
    const [e] = spend.entries();
    assert.equal(e.amount_usd, 0.42);
    assert.match(e.note, /may have started a task/);
  },
);

// ---------------------------------------------------------------- Seedance
test(
  'video.seedance: content items, adaptive ratio with an image, tokens settle the ledger',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { api, spend, run } = await setup(t, {
      secret: 'ark_api_key',
      urlEnv: 'MX_ARK_URL',
      urlSuffix: '/api/v3',
      routes: (req, _b, st) => {
        if (req.method === 'POST' && req.path === '/api/v3/contents/generations/tasks') return [200, { id: 'cgt-1' }];
        if (req.path === '/api/v3/contents/generations/tasks/cgt-1') {
          st.polls += 1;
          if (st.polls < 2) return [200, { id: 'cgt-1', status: 'queued' }];
          return [
            200,
            {
              id: 'cgt-1',
              status: 'succeeded',
              content: { video_url: `${req.base}/v/cgt-1.mp4` },
              usage: { completion_tokens: 108000, total_tokens: 108000 },
            },
          ];
        }
        if (req.path === '/v/cgt-1.mp4') return { video: true };
      },
    });
    const { result, log } = await run('video.seedance', {
      prompt: 'A paper boat',
      image: 'still.png',
      seconds: 5,
      seed: 3,
    });
    const create = api.state.requests.find((r) => r.method === 'POST');
    assert.equal(create.body.model, 'dreamina-seedance-2-0-260128');
    assert.equal(create.body.ratio, 'adaptive');
    assert.equal(create.body.watermark, false);
    assert.equal(create.body.seed, 3);
    assert.deepEqual(
      create.body.content.map((c) => c.role ?? c.type),
      ['text', 'first_frame'],
    );
    // 108000 tokens at 7.0 USD per million
    assert.equal(result.cost.usd, 0.756);
    assert.equal(spend.entries()[0].credits, 108000);
    assert.ok(result.warnings.some((w) => /seed/.test(w)));
    noLeak(result, log);
  },
);

// ---------------------------------------------------------------- OpenRouter
test(
  'video.openrouter: frame_images, usage.cost settles exactly, content is fetched with the key',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { api, spend, run } = await setup(t, {
      secret: 'openrouter_api_key',
      urlEnv: 'MX_OPENROUTER_URL',
      urlSuffix: '/api/v1',
      routes: (req, _b, st) => {
        if (req.method === 'POST' && req.path === '/api/v1/videos')
          return [202, { id: 'or-5', polling_url: '/api/v1/videos/or-5', status: 'pending' }];
        if (req.path === '/api/v1/videos/or-5') {
          st.polls += 1;
          if (st.polls < 2) return [200, { id: 'or-5', status: 'in_progress' }];
          return [200, { id: 'or-5', status: 'completed', usage: { cost: 0.4, is_byok: false } }];
        }
        if (req.path === '/api/v1/videos/or-5/content') return { video: true };
      },
    });
    const { result, log } = await run('video.openrouter', {
      prompt: 'A kite rises',
      image: 'still.png',
      seconds: 5,
      aspect: '9:16',
      seed: 9,
    });
    const create = api.state.requests.find((r) => r.method === 'POST');
    assert.equal(create.body.model, 'minimax/hailuo-3-max');
    assert.equal(create.body.aspect_ratio, '9:16');
    assert.equal(create.body.frame_images[0].frame_type, 'first_frame');
    const dl = api.state.requests.find((r) => r.path.endsWith('/content'));
    assert.equal(dl.auth, `Bearer ${CANARY}`);
    assert.deepEqual(result.cost, { usd: 0.4, estimated: false, credits: null, charged: true });
    assert.equal(spend.report().budgets[0].left_usd, 4.6);
    noLeak(result, log);
  },
);

test('video.openrouter: a model with no price needs max_usd', needs('ffmpeg', 'ffprobe'), async (t) => {
  const { api, run } = await setup(t, {
    secret: 'openrouter_api_key',
    urlEnv: 'MX_OPENROUTER_URL',
    routes: () => [500, {}],
  });
  await assert.rejects(
    () => run('video.openrouter', { prompt: 'x', model: 'google/veo-3.1' }),
    /no price known for openrouter .*pass max_usd/,
  );
  assert.equal(api.state.requests.length, 0);
});
