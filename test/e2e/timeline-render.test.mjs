// A timeline rendered for real: a page (with inline vars and a fade-in), a still placed off-centre, a video clip at
// half opacity and a panned, faded sound become one mp4 through the plan's jobs. Checked by measuring the film:
// pixel colours at known moments and the level of each audio channel (a video's sound comes from an audio track).
// Clips overlap on one track, as the engine allows: the still over the page on v1, and two sounds on a1.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../../src/lib/config.mjs';
import { parseDuration, runFfmpeg } from '../../src/lib/ffmpeg.mjs';
import { serve } from '../../src/server/main.mjs';
import { needs } from '../helpers/needs.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The page paints the colour it is given in window.FILL (from the clip's page.vars).
const PAGE = `<!doctype html><html><body style="margin:0"><canvas id="c" width="640" height="360"></canvas><script>
const g = document.getElementById('c').getContext('2d');
window.__motion = { ready: true, duration: 10, size: { width: 640, height: 360 },
  seek(t) { g.fillStyle = window.FILL || '#ffffff'; g.fillRect(0, 0, 640, 360); } };
window.__motion.seek(0);</script></body></html>`;

test('timeline render: page, still, video and sound into one film', needs('chromium', 'ffmpeg'), async (t) => {
  const ws = await mkTmp();
  const dir = path.join(ws, 'films/r');
  await mkdir(dir, { recursive: true });
  const ff = (args) => runFfmpeg(['-hide_banner', '-nostdin', '-v', 'error', '-y', ...args]);
  await ff([
    '-f',
    'lavfi',
    '-i',
    'color=c=0x00ff00:s=320x180:r=30:d=3',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=660:duration=3',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    path.join(dir, 'green.mp4'),
  ]);
  await ff(['-f', 'lavfi', '-i', 'color=c=0xff0000:s=100x100', '-frames:v', '1', path.join(dir, 'red.png')]);
  await ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-ac', '1', path.join(dir, 'tone.wav')]);
  await writeFile(path.join(dir, 'page.html'), PAGE);

  const config = loadConfig({
    ...process.env,
    MX_WORKSPACE: ws,
    MX_PORT: '0',
    MX_ALLOWED_HOSTS: '*',
    MX_ALLOWED_ORIGINS: '',
    MX_EXTENSIONS_DIR: '',
    MX_LOG_LEVEL: 'silent',
  });
  const svc = await serve(config);
  t.after(async () => {
    await svc.close();
    await rmTmp(ws);
  });
  const base = `http://127.0.0.1:${svc.port}`;
  const call = async (method, route, body) => {
    const r = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  const put = await call('PUT', '/v1/timelines/film', {
    format: 'timeline/1',
    fps: 30,
    width: 640,
    height: 360,
    background: '#000000',
    tracks: [
      { id: 'v1', kind: 'picture' },
      { id: 'a1', kind: 'audio' },
    ],
    clips: [
      {
        id: 'p',
        track: 'v1',
        start_s: 0,
        dur_s: 2,
        src: 'films/r/page.html',
        page: { vars: { FILL: '#0000ff' } },
        look: { fade_in_s: 0.5 },
      },
      {
        id: 'v',
        track: 'v1',
        start_s: 2,
        dur_s: 2,
        in_s: 0.5,
        src: 'films/r/green.mp4',
        look: { fit: 'cover', opacity: 0.5 },
      },
      // on the page's own track: it starts later, so it is drawn over the page
      { id: 'i', track: 'v1', start_s: 0.5, dur_s: 1, src: 'films/r/red.png', look: { fit: 'none', x: -200 } },
      { id: 's', track: 'a1', start_s: 0, dur_s: 4, src: 'films/r/tone.wav', mix: { pan: -1, fade_out_s: 1 } },
      // the video's own sound, from an audio track (picture tracks are silent), panned the other way; it overlaps
      // the tone on the same track, and both play
      { id: 'vs', track: 'a1', start_s: 2, dur_s: 2, in_s: 0.5, src: 'films/r/green.mp4', mix: { pan: 1 } },
    ],
    markers: [],
    render: { picture: { workers: 1 } },
  });
  assert.equal(put.status, 201, JSON.stringify(put.body));

  const start = await call('POST', '/v1/timelines/film/render', { author: 'e2e' });
  assert.equal(start.status, 202, JSON.stringify(start.body));
  assert.deepEqual(
    start.body.stages.map((s) => s.id),
    ['frames:v', 'picture', 'mix', 'mux'],
  );
  let rec = start.body;
  for (let i = 0; i < 600 && rec.status === 'running'; i++) {
    await sleep(500);
    rec = (await call('GET', `/v1/timelines/film/renders/${rec.id}`)).body;
  }
  assert.equal(rec.status, 'succeeded', JSON.stringify(rec, null, 1));
  const film = path.join(ws, '.mx', 'jobs', rec.stages.find((s) => s.id === 'mux').job, 'out', 'video.mp4');

  const info = await runFfmpeg(['-hide_banner', '-nostdin', '-i', film, '-f', 'null', '-']);
  assert.ok(Math.abs(parseDuration(info.stderr) - 4) < 0.1, `4 s long: ${parseDuration(info.stderr)}`);
  assert.match(info.stderr, /Audio: aac/);

  /** The mean colour of a 6x6 patch around (x, y) at time t. */
  const pixel = async (t, x, y) => {
    const { stdout } = await runFfmpeg([
      ...['-hide_banner', '-nostdin', '-v', 'error', '-ss', String(t), '-i', film, '-frames:v', '1'],
      ...['-vf', `crop=6:6:${x - 3}:${y - 3},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    ]);
    return [...stdout.subarray(0, 3)];
  };
  const near = (got, want, tol, what) =>
    assert.ok(
      got.every((v, i) => Math.abs(v - want[i]) <= tol),
      `${what}: got rgb(${got.join(', ')}), want about rgb(${want.join(', ')})`,
    );
  // the page paints what its vars say, and fades in over black
  near(await pixel(1.0, 560, 300), [0, 0, 255], 30, 'page at 1.0 s (vars FILL)');
  const early = await pixel(0.1, 560, 300);
  assert.ok(early[2] > 10 && early[2] < 110, `page fading in at 0.1 s: blue ${early[2]}`);
  // the still sits 200 px left of centre at its own size, over the page on the same track
  near(await pixel(1.0, 120, 180), [255, 0, 0], 30, 'still at 1.0 s');
  near(await pixel(1.0, 320, 180), [0, 0, 255], 30, 'beside the still at 1.0 s');
  near(await pixel(1.7, 120, 180), [0, 0, 255], 30, 'the still has ended at 1.7 s');
  // the video covers the frame at half opacity over the black background
  near(await pixel(3.0, 320, 180), [0, 128, 0], 30, 'video at 3.0 s');

  /** RMS level per channel, in dB, from `from` for `len` seconds. */
  const levels = async (from, len) => {
    const { stderr } = await runFfmpeg([
      ...['-hide_banner', '-nostdin', '-ss', String(from), '-t', String(len), '-i', film],
      ...['-af', 'astats=measure_overall=none:measure_perchannel=RMS_level', '-f', 'null', '-'],
    ]);
    return [...stderr.matchAll(/RMS level dB: (\S+)/g)].map((m) => (m[1] === '-inf' ? -200 : Number(m[1])));
  };
  const [left, right] = await levels(1, 1);
  assert.ok(left > -40 && left - right > 30, `panned hard left: L ${left} dB, R ${right} dB`);
  const [, rightLater] = await levels(2.3, 1);
  assert.ok(rightLater > -40, `the video's sound, panned right, from 2 s: R ${rightLater} dB`);
  const [tail] = await levels(3.6, 0.3);
  assert.ok(tail < left - 6, `fading out at the end: ${tail} dB against ${left} dB`);
});
