// audio.mix and audio.levels with a tempo given inline: bar and beat times need no timeline file.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { buildPlan } from '../../src/lib/mix/plan.mjs';
import { writeFixture } from '../helpers/fixtures.mjs';
import { needs } from '../helpers/needs.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';
import { runTool } from '../helpers/tool-harness.mjs';

test('audio.mix: fractional bars and beat offsets from an inline tempo', needs('ffmpeg'), async () => {
  const ws = await mkTmp();
  try {
    await writeFixture(ws, 'hit.wav', { sine: { seconds: 0.2, freq: 880 } });
    const input = {
      duration_s: 6,
      tempo: { bpm: 120 }, // a beat is 0.5 s, a bar 2 s
      tracks: [
        {
          name: 'fx',
          clips: [
            { src: 'hit.wav', at: 'bar:1.25', name: 'a' }, // 2.5 s
            { src: 'hit.wav', at: 'bar:2-1b', name: 'b' }, // 3.5 s
            { src: 'hit.wav', land_at: 'beat:9.5', onset_s: 0.05, name: 'c' }, // heard at 4.75 s, starts 4.7 s
          ],
        },
      ],
    };
    const plan = await buildPlan(input);
    const at = Object.fromEntries(plan.tracks[0].clips.map((c) => [c.name, c.atS]));
    assert.deepEqual(at, { a: 2.5, b: 3.5, c: 4.7 });
    const { result } = await runTool('audio.mix', input, { workspace: ws });
    assert.equal(result.duration_s, 6);
    assert.ok(result.tracks.fx.sample_peak_dbfs > -30, 'the three hits are in the mix');
  } finally {
    await rmTmp(ws);
  }
});

test('audio.mix: marker: times from a timeline/1 document, tempo over its grid', needs('ffmpeg'), async () => {
  const ws = await mkTmp();
  try {
    await writeFixture(ws, 'hit.wav', { sine: { seconds: 0.2, freq: 880 } });
    await writeFixture(ws, 'timeline.json', {
      json: { format: 'timeline/1', grid: { bpm: 60 }, tracks: [], clips: [], markers: [{ id: 'drop', at_s: 3 }] },
    });
    const input = {
      duration_s: 6,
      timeline: 'timeline.json',
      tempo: { bpm: 120 },
      tracks: [{ name: 'fx', clips: [{ src: 'hit.wav', at: 'marker:drop-1b', name: 'a' }] }],
    };
    const plan = await buildPlan({ ...input, timeline: path.join(ws, 'timeline.json') });
    assert.equal(plan.tracks[0].clips[0].atS, 2.5);
    const { result } = await runTool('audio.mix', input, { workspace: ws });
    assert.equal(result.duration_s, 6);
  } finally {
    await rmTmp(ws);
  }
});

test('audio.levels: windows on fractional bars with an inline tempo', needs('ffmpeg'), async () => {
  const ws = await mkTmp();
  try {
    await writeFixture(ws, 'tone.wav', { sine: { seconds: 4, freq: 440 } });
    const { result } = await runTool(
      'audio.levels',
      { input: 'tone.wav', tempo: { bpm: 120 }, windows: [{ name: 'w', from: 'bar:0.5', to: 'bar:1+1b' }] },
      { workspace: ws },
    );
    assert.equal(result.rows[0].from, 1);
    assert.equal(result.rows[0].to, 2.5);
  } finally {
    await rmTmp(ws);
  }
});
