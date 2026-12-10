// video.comfyui against a local fake ComfyUI server: bindings, upload, queue, history, download, ledger, resume.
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

const TOKEN = 'comfy_canary_DO_NOT_LEAK_42';

let mp4Promise;
/** A real 1 s H.264 MP4 (64x36, 24 fps), made once. */
function clipBytes(file) {
  mp4Promise ??= runFfmpeg([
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
    file,
  ]).then(() => readFile(file));
  return mp4Promise;
}

/** A fake ComfyUI: /upload/image, /prompt, /history/:id, /queue, /view. */
async function startFake(mp4, opts = {}) {
  const state = { prompts: [], uploads: 0, auth: [], polls: 0, ...opts };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      state.auth.push(req.headers.authorization ?? null);
      const url = new URL(req.url, 'http://x');
      const json = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.method === 'POST' && url.pathname === '/upload/image') {
        state.uploads += 1;
        return json(200, { name: 'mx-upload.png', subfolder: '', type: 'input' });
      }
      if (req.method === 'POST' && url.pathname === '/prompt') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        state.prompts.push(body);
        state.lastId = `p-${state.prompts.length}`;
        return json(200, { prompt_id: state.lastId, number: 1, node_errors: {} });
      }
      if (url.pathname === '/queue') {
        // Until it shows in /history, the prompt is in the queue (as the real server does).
        return json(200, { queue_running: [[0, state.lastId ?? 'p-77', {}]], queue_pending: [] });
      }
      const m = /^\/history\/(.+)$/.exec(url.pathname);
      if (m) {
        state.polls += 1;
        if (state.polls < 2) return json(200, {});
        if (state.fail) {
          return json(200, {
            [m[1]]: {
              outputs: {},
              status: {
                status_str: 'error',
                completed: false,
                messages: [['execution_error', { node_type: 'KSampler', exception_message: 'out of memory' }]],
              },
            },
          });
        }
        return json(200, {
          [m[1]]: {
            outputs: {
              9: { images: [{ filename: 'preview.png', subfolder: '', type: 'temp' }] },
              20: { gifs: [{ filename: 'clip_00001.mp4', subfolder: 'video', type: 'output' }] },
            },
            status: { status_str: 'success', completed: true, messages: [] },
          },
        });
      }
      if (url.pathname === '/view') {
        state.view = Object.fromEntries(url.searchParams);
        res.writeHead(200, { 'content-type': 'video/mp4' });
        return res.end(mp4);
      }
      json(404, { error: 'no route' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

const WORKFLOW = {
  3: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, model: ['4', 0] } },
  6: { class_type: 'CLIPTextEncode', inputs: { text: 'old', clip: ['4', 1] } },
  12: { class_type: 'LoadImage', inputs: { image: 'x.png' } },
  40: { class_type: 'EmptyLatentVideo', inputs: { length: 25, width: 512, height: 512 } },
};

async function setup(t, fakeOpts) {
  const ws = await mkTmp();
  const secrets = path.join(ws, '..', `${path.basename(ws)}-secrets`);
  await mkdir(secrets, { recursive: true });
  const mp4 = await clipBytes(path.join(secrets, 'src.mp4'));
  const fake = await startFake(mp4, fakeOpts);
  await writeFile(path.join(secrets, 'comfyui_url'), `${fake.url}\n`);
  await writeFile(path.join(secrets, 'comfyui_token'), `${TOKEN}\n`);
  await mkdir(path.join(ws, 'workflows'), { recursive: true });
  await writeFile(path.join(ws, 'workflows/i2v.api.json'), JSON.stringify(WORKFLOW));
  await writeFile(path.join(ws, 'still.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  const config = testConfig(ws, { MX_SECRETS_DIR: secrets });
  const spend = createSpend({ stateDir: config.stateDir });
  t.after(async () => {
    await fake.close();
    await rmTmp(ws);
    await rmTmp(secrets);
  });
  return { ws, config, fake, spend };
}

const INPUT = {
  prompt: 'She turns to the window',
  style: '35mm film',
  camera: ['push-in'],
  image: 'still.png',
  workflow: 'workflows/i2v.api.json',
  bind: {
    prompt: '6.inputs.text',
    image: '12.inputs.image',
    seed: '3.inputs.seed',
    frames: '40.inputs.length',
    width: '40.inputs.width',
    height: '40.inputs.height',
  },
  set: { '3.inputs.steps': 30 },
  seconds: 5,
  fps: 24,
  frames_plus_one: true,
  aspect: '9:16',
  resolution: '720p',
  seed: 7,
  name: 's04',
};

test(
  'video.comfyui: fills the workflow, uploads the image, waits, downloads the video, records the call',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { ws, config, fake, spend } = await setup(t);
    const { result, outputs, log } = await runTool('video.comfyui', INPUT, {
      workspace: ws,
      config,
      spend,
      project: 'upstairs',
    });
    const sent = fake.state.prompts[0].prompt;
    assert.equal(
      sent[6].inputs.text,
      'She turns to the window\nStyle: 35mm film\nCamera: the camera pushes in slowly.',
    );
    assert.deepEqual(sent[6].inputs.clip, ['4', 1], 'links are left alone');
    assert.equal(sent[12].inputs.image, 'mx-upload.png');
    assert.equal(sent[3].inputs.seed, 7);
    assert.equal(sent[3].inputs.steps, 30);
    assert.deepEqual([sent[40].inputs.length, sent[40].inputs.width, sent[40].inputs.height], [121, 720, 1280]);
    assert.equal(fake.state.uploads, 1);
    assert.deepEqual(fake.state.view, { filename: 'clip_00001.mp4', subfolder: 'video', type: 'output' });
    assert.ok(
      fake.state.auth.every((a) => a === `Bearer ${TOKEN}`),
      'the token goes to every request',
    );
    assert.equal(result.file, 's04.mp4');
    assert.deepEqual([result.width, result.height, result.fps, result.has_audio], [64, 36, 24, false]);
    assert.equal(result.task_id, 'p-1');
    assert.equal(result.camera_applied, 'prompt');
    assert.deepEqual(result.cost, { usd: 0, estimated: true, credits: null, charged: true });
    assert.ok(outputs.some((o) => o.name === 's04.mp4'));
    const [entry] = spend.entries();
    assert.equal(entry.provider, 'comfyui');
    assert.equal(entry.project, 'upstairs');
    assert.equal(entry.billing, 'self-hosted');
    assert.equal(entry.task_id, 'p-1');
    assert.equal(entry.units, 5);
    assert.ok(!JSON.stringify(result).includes(TOKEN) && !log.includes(TOKEN), 'the token never leaks');
  },
);

test(
  'video.comfyui: task_id fetches the earlier prompt without queueing or charging again',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { ws, config, fake, spend } = await setup(t);
    const { result } = await runTool('video.comfyui', { ...INPUT, task_id: 'p-77' }, { workspace: ws, config, spend });
    assert.equal(fake.state.prompts.length, 0);
    assert.equal(result.task_id, 'p-77');
    assert.equal(result.cost.charged, false);
    assert.equal(spend.entries().length, 0);
  },
);

test(
  'video.comfyui: an execution error fails the job with the node and message',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { ws, config, spend } = await setup(t, { fail: true });
    await assert.rejects(
      () => runTool('video.comfyui', INPUT, { workspace: ws, config, spend }),
      (e) => e.type === 'provider-error' && /KSampler out of memory/.test(e.message),
    );
  },
);

test(
  'video.comfyui: the editor format and unknown nodes are refused before anything is queued',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { ws, config, fake, spend } = await setup(t);
    await writeFile(path.join(ws, 'workflows/editor.json'), JSON.stringify({ nodes: [], links: [] }));
    await assert.rejects(
      () => runTool('video.comfyui', { ...INPUT, workflow: 'workflows/editor.json' }, { workspace: ws, config, spend }),
      (e) => e.type === 'invalid-input' && /Export \(API\)/.test(e.message),
    );
    await assert.rejects(
      () =>
        runTool('video.comfyui', { ...INPUT, bind: { prompt: '99.inputs.text' } }, { workspace: ws, config, spend }),
      (e) => e.type === 'invalid-input' && /no node "99"/.test(e.message),
    );
    assert.equal(fake.state.prompts.length, 0);
  },
);

test(
  'video.comfyui: a paid price table with no budget refuses the call before it is queued',
  needs('ffmpeg', 'ffprobe'),
  async (t) => {
    const { ws, fake } = await setup(t);
    const prices = path.join(ws, '..', `${path.basename(ws)}-prices`);
    await mkdir(prices, { recursive: true });
    t.after(() => rmTmp(prices));
    await writeFile(
      path.join(prices, 'comfyui.json'),
      JSON.stringify({ billing: 'api', rules: [{ usd_per_unit: 0.1 }] }),
    );
    const secrets = path.join(ws, '..', `${path.basename(ws)}-secrets`);
    const config = testConfig(ws, { MX_SECRETS_DIR: secrets, MX_PRICES_DIRS: prices });
    const spend = createSpend({ stateDir: config.stateDir });
    await assert.rejects(
      () => runTool('video.comfyui', INPUT, { workspace: ws, config, spend }),
      (e) => e.type === 'budget-exceeded' && /estimated at 0\.5 USD/.test(e.message),
    );
    assert.equal(fake.state.prompts.length, 0);
    await spend.setBudgets([{ id: 'ws', limit_usd: 1 }]);
    const { result } = await runTool('video.comfyui', INPUT, { workspace: ws, config, spend });
    assert.equal(result.cost.usd, 0.5);
    assert.equal(spend.report().budgets[0].left_usd, 0.5);
  },
);
