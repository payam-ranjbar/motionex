// media.motion: still stretches, jumps, and the change on given moments, on a video made for the test.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { runFfmpeg } from '../../src/lib/ffmpeg.mjs';
import { needs } from '../helpers/needs.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';
import { runTool } from '../helpers/tool-harness.mjs';

const FPS = 20;
const W = 64;
const H = 36;

/**
 * 6 s at 20 fps, 120 bpm (a beat every 0.5 s):
 *   0-2 s  a bar that slides one pixel per frame, and jumps 3 px on every beat
 *   2-4 s  nothing moves
 *   4 s    the whole frame flips from dark to light (a hard cut), then the bar slides on
 */
async function makeVideo(file) {
  const frames = 6 * FPS;
  const raw = Buffer.alloc(frames * W * H);
  let x = 0;
  for (let f = 0; f < frames; f++) {
    const t = f / FPS;
    if (t < 2) x += f > 0 && f % (FPS / 2) === 0 ? 3 : 1;
    else if (t >= 4) x += 1;
    const bg = t >= 4 ? 200 : 20;
    const fg = t >= 4 ? 40 : 230;
    for (let y = 0; y < H; y++) {
      for (let xx = 0; xx < W; xx++) raw[f * W * H + y * W + xx] = (xx - x + 640) % W < 10 ? fg : bg;
    }
  }
  await runFfmpeg(
    [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      '-s',
      `${W}x${H}`,
      '-r',
      String(FPS),
      '-i',
      '-',
      '-c:v',
      'libx264',
      '-qp',
      '0',
      '-pix_fmt',
      'yuv420p',
      file,
    ],
    { input: raw },
  );
}

test('media.motion: still stretch, a jump, beats that stand out, change per bar', needs('ffmpeg'), async () => {
  const ws = await mkTmp();
  try {
    await makeVideo(path.join(ws, 'v.mp4'));
    const { result, outputs } = await runTool(
      'media.motion',
      {
        video: 'v.mp4',
        fps: FPS,
        width: W,
        tempo: { bpm: 120 },
        points_every: { unit: 'beat', to: 2 },
        points: ['beat:5', 4],
        spans_every: { unit: 'bar' },
        spans: [{ name: 'hold', from: 2.2, to: 3.8 }],
      },
      { workspace: ws },
    );
    assert.equal(result.frames, 120);
    assert.deepEqual([result.width, result.height], [W, H]);
    // one still stretch, about 2-4 s
    assert.equal(result.still.length, 1);
    assert.ok(
      Math.abs(result.still[0].from_s - 2) < 0.15 && Math.abs(result.still[0].to_s - 4) < 0.15,
      JSON.stringify(result.still),
    );
    assert.ok(Math.abs(result.still_share - 1 / 3) < 0.05, `still_share ${result.still_share}`);
    // one jump, at 4 s
    assert.equal(result.jumps.length, 1);
    assert.ok(Math.abs(result.jumps[0].t_s - 4) < 0.051, JSON.stringify(result.jumps));
    // beats 1-3 (0.5, 1.0, 1.5 s) stand out; beat 0 has nothing before it; beat 5 (2.5 s) is in the hold
    const byT = Object.fromEntries(result.points.map((p) => [p.t_s, p]));
    for (const t of [0.5, 1, 1.5]) assert.equal(byT[t].stands_out, true, `beat at ${t}: ${JSON.stringify(byT[t])}`);
    assert.equal(byT[2.5].stands_out, false);
    assert.equal(byT[2.5].on, 0);
    assert.equal(byT[4].stands_out, true);
    assert.equal(result.points.length, 6);
    // bars of 2 s: moving, still, moving; and the named span is still
    assert.equal(result.spans.length, 4);
    const [hold, b0, b1, b2] = result.spans;
    assert.equal(hold.name, 'hold');
    assert.equal(hold.mean, 0);
    assert.equal(hold.still_share, 1);
    assert.ok(b0.mean > 1 && b1.mean === 0 && b2.mean > 1, JSON.stringify([b0, b1, b2]));
    assert.ok(result.first_frame.contrast > 20);
    assert.deepEqual(
      outputs.map((o) => o.name),
      ['motion.json'],
    );

    // a section only, in seconds, with no tempo
    const part = await runTool(
      'media.motion',
      { video: 'v.mp4', fps: FPS, width: W, from_s: 2.5, to_s: 3.5, spans_every: { unit: 's', step: 0.5 } },
      { workspace: ws },
    );
    assert.equal(part.result.still_share, 1);
    assert.equal(part.result.spans.length, 2);
    assert.equal(part.result.spans[0].from_s, 2.5);

    await assert.rejects(
      runTool('media.motion', { video: 'v.mp4', points_every: { unit: 'beat' } }, { workspace: ws }),
      (e) => e.type === 'invalid-input' && /needs `tempo`/.test(e.detail),
    );
  } finally {
    await rmTmp(ws);
  }
});
