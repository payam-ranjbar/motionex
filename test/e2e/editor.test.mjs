// The timeline editor page in a real browser, against the real service: an agent's change arrives live and flashes,
// scrubbing seeks a scene page and shows a video, S cuts at the playhead, dragging moves a clip, Ctrl+Z undoes, a
// locked track refuses an agent, an inspector form edits a clip's look, the Render tab shows the jobs, the Tools tab
// runs a tool and places its output (on a picked track even over another clip, shown in rows), and the page logs no
// errors.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { launchBrowser } from '../../src/lib/browser.mjs';
import { loadConfig } from '../../src/lib/config.mjs';
import { runFfmpeg } from '../../src/lib/ffmpeg.mjs';
import { serve } from '../../src/server/main.mjs';
import { needs } from '../helpers/needs.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SCENE = `<!doctype html><html><body style="margin:0;background:#102030"><canvas id="c" width="640" height="360"></canvas>
<script>const g = document.getElementById('c').getContext('2d');
window.__motion = { ready: true, duration: 10, size: { width: 640, height: 360 }, seek(t) {
  g.fillStyle = '#102030'; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fb923c'; g.fillRect(40 + t * 100, 150, 60, 60); } };
window.__motion.seek(0);</script></body></html>`;

test('editor page: live agent edits, scrub, cut, drag, undo, lock', needs('chromium', 'ffmpeg'), async (t) => {
  const ws = await mkTmp();
  await mkdir(path.join(ws, 'films/demo'), { recursive: true });
  const ff = (args) => runFfmpeg(['-hide_banner', '-nostdin', '-v', 'error', '-y', ...args]);
  await ff([
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=320x180:rate=30:duration=4',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    path.join(ws, 'films/demo/shot.mp4'),
  ]);
  await ff(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=8', path.join(ws, 'films/demo/music.wav')]);
  await writeFile(path.join(ws, 'films/demo/scene.html'), SCENE);

  // A real port (not 0), so the default Host and Origin guards apply to the page exactly as in use.
  const port = await new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const p = probe.address().port;
      probe.close(() => resolve(p));
    });
  });
  const config = loadConfig({
    ...process.env,
    MX_WORKSPACE: ws,
    MX_PORT: String(port),
    MX_ALLOWED_HOSTS: '',
    MX_ALLOWED_ORIGINS: '',
    MX_EXTENSIONS_DIR: '',
    MX_LOG_LEVEL: 'silent',
  });
  const svc = await serve(config);
  const base = `http://127.0.0.1:${svc.port}`;
  const browser = await launchBrowser(loadConfig());
  t.after(async () => {
    await browser.close();
    await svc.close();
    await rmTmp(ws);
  });
  const call = async (method, route, body) => {
    const r = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const made = await call('PUT', '/v1/timelines/demo', {
    format: 'timeline/1',
    fps: 30,
    width: 640,
    height: 360,
    grid: { bpm: 120 },
    tracks: [
      { id: 'v2', kind: 'picture', name: 'Titles' },
      { id: 'v1', kind: 'picture' },
      { id: 'a1', kind: 'audio' },
    ],
    clips: [
      { id: 'c1', track: 'v1', start_s: 0, dur_s: 3, src: 'films/demo/scene.html' },
      { id: 'c2', track: 'v1', start_s: 3, dur_s: 3, src: 'films/demo/shot.mp4' },
      { id: 'c3', track: 'v2', start_s: 6, dur_s: 2, name: 'END CARD' },
      { id: 'c4', track: 'a1', start_s: 0, dur_s: 8, src: 'films/demo/music.wav' },
    ],
    markers: [],
  });
  assert.equal(made.status, 201);

  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${base}/edit?t=demo`);
  await page.waitForFunction(() => document.querySelectorAll('.clip').length === 4);
  const ruler = await page.locator('#ruler').boundingBox();
  const pps = await page.evaluate(() => S.pps);
  const scrub = async (s) => {
    await page.mouse.click(ruler.x + s * pps, ruler.y + 10);
    await sleep(400);
  };

  await scrub(1.5);
  await page.waitForFunction(() => [...S.layers.values()].some((L) => L.kind === 'page' && L.last > 1.4), null, {
    timeout: 10_000,
  });

  await call('POST', '/v1/timelines/demo/ops', {
    ops: [{ op: 'split_clip', id: 'c2', at_s: 4.5 }],
    author: 'agent:editor',
  });
  await page.waitForFunction(() => document.querySelectorAll('.clip').length === 5);
  assert.ok((await page.locator('.clip.flash').count()) >= 1, 'the agent change flashes');
  assert.match(await page.locator('#feed').textContent(), /agent:editor/);
  await scrub(4);
  await page.waitForFunction(() =>
    [...S.layers.values()].some((L) => L.kind === 'video' && L.el.style.display === 'block'),
  );

  await scrub(2);
  await page.keyboard.press('s');
  await sleep(500);
  let tl = (await call('GET', '/v1/timelines/demo')).body;
  assert.equal(tl.updated_by, 'human');
  assert.equal(tl.timeline.clips.length, 7, 'S cut the scene and the music at 2 s');

  const card = await page.locator('.clip[data-id="c3"]').boundingBox();
  await page.mouse.move(card.x + 20, card.y + card.height / 2);
  await page.mouse.down();
  await page.mouse.move(card.x + 20 - pps * 0.5, card.y + card.height / 2, { steps: 4 });
  await page.mouse.move(card.x + 20 - pps * 1.0, card.y + card.height / 2, { steps: 4 });
  await page.mouse.up();
  await sleep(500);
  tl = (await call('GET', '/v1/timelines/demo')).body;
  assert.ok(Math.abs(tl.timeline.clips.find((c) => c.id === 'c3').start_s - 5) < 0.05, 'dragged 1 s earlier');

  await page.keyboard.press('Control+z');
  await sleep(500);
  tl = (await call('GET', '/v1/timelines/demo')).body;
  assert.equal(tl.timeline.clips.find((c) => c.id === 'c3').start_s, 6, 'ctrl+z undid the move');

  await page.locator('.hd[data-track="a1"] button[data-t="locked"]').click();
  await sleep(400);
  const refused = await call('POST', '/v1/timelines/demo/ops', {
    ops: [{ op: 'remove_clip', id: 'c4' }],
    author: 'agent:editor',
  });
  assert.equal(refused.status, 422);
  assert.match(refused.body.detail, /locked/);

  // Inspect: a clip's look is a form from the engine schema; an edit lands as a merge and the preview draws it
  const shot = await page.locator('.clip[data-id="c2"]').boundingBox();
  await page.mouse.click(shot.x + 15, shot.y + 10);
  await page.waitForFunction(() => document.querySelector('#pane-inspect')?.textContent.includes('Look'));
  const opacity = page.locator('#pane-inspect input[data-path="opacity"]');
  await opacity.fill('0.5');
  await opacity.press('Tab');
  await sleep(600);
  tl = (await call('GET', '/v1/timelines/demo')).body;
  assert.deepEqual(tl.timeline.clips.find((c) => c.id === 'c2').look, { opacity: 0.5 });
  await scrub(3.5);
  await page.waitForFunction(() =>
    [...S.layers.values()].some(
      (L) => L.kind === 'video' && L.el.style.display === 'block' && L.el.style.opacity === '0.5',
    ),
  );
  // a track's settings: core fields and the mixer's
  await page.locator('.hd[data-track="a1"] .n').click();
  await page.waitForFunction(() => /mixer name/.test(document.querySelector('#pane-inspect').textContent));

  // Render: the plan lists the jobs
  await page.locator('#tabs button[data-tab="render"]').click();
  await page.locator('#rplan').click();
  await page.waitForFunction(() => /picture\.render/.test(document.querySelector('#rplanout').textContent));
  assert.match(await page.locator('#rplanout').textContent(), /audio\.mix/);

  // Tools: run a free tool from its example and place its output (a1 is locked, so on a new audio track)
  await page.locator('#tabs button[data-tab="tools"]').click();
  await page.selectOption('#tsel', 'sfx.synth');
  if (await page.locator('#tex').count()) await page.selectOption('#tex', '0');
  await page.locator('#trun').click();
  await page.waitForSelector('#tjobs .st-succeeded', { timeout: 60_000 });
  const before = (await call('GET', '/v1/timelines/demo')).body.timeline;
  await page.locator('#tjobs button[data-place]').first().click();
  await page.waitForFunction((n) => document.querySelectorAll('.clip').length === n + 1, before.clips.length);
  tl = (await call('GET', '/v1/timelines/demo')).body.timeline;
  const placed = tl.clips.find((c) => !before.clips.some((b) => b.id === c.id));
  assert.match(placed.src, /^job:job_[0-9a-f]+\/.+\.wav$/);
  assert.equal(tl.tracks.find((x) => x.id === placed.track).kind, 'audio');
  assert.notEqual(placed.track, 'a1', 'not on the locked track');

  // Overlap, as the engine allows: unlock a1, pick it, and place the sound there again, over the music
  await page.locator('.hd[data-track="a1"] button[data-t="locked"]').click();
  await page.waitForFunction(() => !S.doc.tracks.find((t) => t.id === 'a1').locked);
  await page.locator('.hd[data-track="a1"] .n').click();
  await page.locator('#tabs button[data-tab="tools"]').click();
  await page.locator('#tjobs button[data-place]').first().click();
  await page.waitForFunction((n) => S.doc.clips.length === n + 1, tl.clips.length);
  tl = (await call('GET', '/v1/timelines/demo')).body.timeline;
  const onA1 = tl.clips.filter((c) => c.track === 'a1');
  const again = onA1.find((c) => /^job:/.test(c.src));
  assert.ok(again, 'placed on the picked track although the music is there');
  assert.ok(
    onA1.some((c) => c !== again && c.start_s < again.start_s + again.dur_s && c.start_s + c.dur_s > again.start_s),
    'it overlaps the music',
  );
  assert.ok((await page.locator('.lane[data-track="a1"] .clip.stack').count()) >= 2, 'a1 shows its clips in rows');
  assert.deepEqual(errors, []);
});
