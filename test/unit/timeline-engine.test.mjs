// The engine side of a timeline: slots derived from the real tool schemas, checking engine settings, merge patches,
// cuts that split fades and keyframes, and compiling a timeline into the jobs that render it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyOps, checkDoc, mergePatch, TimelineError } from '../../src/lib/timeline-doc.mjs';
import { compileRender, createEngineChecker, encodeVars, SLOTS, slotSchemas } from '../../src/lib/timeline-engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const manifest = (name) => JSON.parse(readFileSync(path.join(ROOT, 'tools', name, 'tool.json'), 'utf8'));
const TOOLS = new Map(
  ['audio.mix', 'picture.render', 'media.mux', 'media.encode'].map((n) => [
    n,
    { manifest: manifest(n), available: true },
  ]),
);
const registry = {
  get: (n) => TOOLS.get(n),
  info: (n) => (n === 'audio.mix' ? { preset_names: ['ducked-bed'] } : {}),
};
const engine = createEngineChecker(registry);

const doc = () => ({
  format: 'timeline/1',
  fps: 30,
  width: 1280,
  height: 720,
  tracks: [
    { id: 'v2', kind: 'picture' },
    { id: 'v1', kind: 'picture' },
    {
      id: 'a1',
      kind: 'audio',
      mix: {
        fx: 'highpass=f=80',
        automation: [
          { at: 0, gain_db: 0 },
          { at: 4, gain_db: -12 },
        ],
      },
    },
  ],
  clips: [
    {
      id: 'c1',
      track: 'v1',
      start_s: 0,
      dur_s: 3,
      src: 'films/a/scene.html',
      page: {
        vars: { LABEL: 'hi' },
        globals: { DATA: 'films/a/data.json' },
        inject: ['films/a/frag.html'],
        query: 'cut=1',
      },
      look: { fade_in_s: 0.5 },
    },
    { id: 'c2', track: 'v1', start_s: 3, dur_s: 3, in_s: 0.5, src: 'films/a/shot.mp4', look: { fit: 'cover' } },
    { id: 'c3', track: 'v2', start_s: 1, dur_s: 1, src: 'films/a/still.png', look: { blend: 'screen' } },
    { id: 'c4', track: 'v2', start_s: 5, dur_s: 1, name: 'END' },
    {
      id: 'c5',
      track: 'a1',
      start_s: 0,
      dur_s: 6,
      src: 'films/a/music.wav',
      gain_db: -6,
      mix: { fade_in_s: 1, fade_out_s: 1, pan: -0.25 },
    },
  ],
  markers: [],
});
const resolve = async (ref) => ({ rel: ref, sha256: 'x'.repeat(64) });
const compile = (d, opts = {}) =>
  compileRender(d, { resolve, compositorPage: '.mx/compositor/t.html', merge: mergePatch, ...opts });

test('slots: derived from the tools, owned fields left out and named', () => {
  const s = slotSchemas(registry);
  const clipMix = s['clip.mix'].schema.properties;
  for (const k of Object.keys(SLOTS['clip.mix'].owned)) assert.equal(clipMix[k], undefined, `clip.mix owns ${k}`);
  for (const k of ['pan', 'fade_in_s', 'fade_out_s', 'onset_s', 'fx']) assert.ok(clipMix[k], k);
  assert.equal(s['track.mix'].schema.required, undefined, 'the track name is owned, so nothing is required');
  assert.ok(s['render.mix'].schema.$defs, 'local refs keep their $defs');
  assert.ok(s['render.mix'].schema.properties.master && s['render.mix'].schema.properties.sidechain);
  assert.equal(s['render.picture'].schema.properties.page, undefined);
  assert.ok(s['render.picture'].schema.properties.workers);
  assert.deepEqual(s['render.mix'].preset_names, ['ducked-bed']);
  assert.equal(s['render.deliver'].tool, 'media.encode');
  assert.ok(s['clip.look'].schema.properties.keys && s['render.frames'].schema.properties.quality);
  const missing = slotSchemas({ get: () => undefined });
  assert.equal(missing['render.mix'].available, false);
});

test('checker: engine settings are validated against the tool schemas, on a copy', () => {
  const d = doc();
  assert.deepEqual(checkDoc(d, '', { engine }), []);
  assert.equal(d.render, undefined, 'defaults are not written into the timeline');
  const bad = doc();
  bad.clips[4].mix.pan = 5;
  bad.clips[0].look.blend = 'nope';
  bad.tracks[2].mix.bus = 7;
  bad.render = { picture: { workers: 0 }, mix: { master: { loudness: { target_lufs: -14, method: 'x' } } } };
  const fields = checkDoc(bad, '', { engine }).map((e) => e.field);
  for (const f of [
    '/clips/4/mix/pan',
    '/clips/0/look/blend',
    '/tracks/2/mix/bus',
    '/render/picture/workers',
    '/render/mix/master/loudness/method',
  ])
    assert.ok(fields.includes(f), `${f} in ${fields}`);
  const misplaced = doc();
  misplaced.clips[0].mix = { pan: 0 };
  misplaced.clips[4].look = { opacity: 1 };
  misplaced.tracks[0].mix = {};
  const msgs = checkDoc(misplaced, '', { engine }).map((e) => `${e.field} ${e.message}`);
  assert.ok(msgs.some((m) => m.startsWith('/clips/0/mix is for clips on audio tracks')));
  assert.ok(msgs.some((m) => m.startsWith('/clips/4/look is for clips on picture tracks')));
  assert.ok(msgs.some((m) => m.startsWith('/tracks/0/mix is for audio tracks')));
  const owned = doc();
  owned.clips[4].mix.at = 3;
  assert.ok(
    checkDoc(owned, '', { engine }).some((e) => e.field === '/clips/4/mix/at'),
    'an owned field is refused',
  );
});

test('ops: merge patches, render settings, and cuts that split fades and keyframes', () => {
  let d = doc();
  d = applyOps(d, [{ op: 'update_clip', id: 'c5', merge: { mix: { pan: 0.5, fade_in_s: null } } }], { engine }).doc;
  assert.deepEqual(d.clips[4].mix, { fade_out_s: 1, pan: 0.5 });
  d = applyOps(d, [{ op: 'set', merge: { render: { mix: { master: { gain_db: -1 } } }, background: '#101010' } }], {
    engine,
  }).doc;
  assert.deepEqual(d.render, { mix: { master: { gain_db: -1 } } });
  d = applyOps(d, [{ op: 'update_track', id: 'a1', merge: { mix: { fx: null } } }], { engine }).doc;
  assert.equal(d.tracks[2].mix.fx, undefined);
  assert.ok(d.tracks[2].mix.automation);
  assert.throws(
    () => applyOps(d, [{ op: 'update_clip', id: 'c5', merge: { mix: { pan: 9 } } }], { engine }),
    (e) => e instanceof TimelineError && e.errors[0].field === '/clips/4/mix/pan',
  );
  assert.throws(() => applyOps(d, [{ op: 'set', fields: { render: { nope: {} } } }]), /unknown field/);
  // a cut keeps the fade-in left, the fade-out right, and moves the right piece's keys
  d.clips[1].look = {
    fade_in_s: 0.2,
    fade_out_s: 0.3,
    keys: [
      { at_s: 0, scale: 1 },
      { at_s: 3, scale: 2 },
    ],
  };
  d.clips[4].mix = { fade_in_s: 1, fade_out_s: 1 };
  d = applyOps(d, [
    { op: 'split_clip', id: 'c2', at_s: 4, new_id: 'c2b' },
    { op: 'split_clip', id: 'c5', at_s: 2, new_id: 'c5b' },
  ]).doc;
  const left = d.clips.find((c) => c.id === 'c2');
  const right = d.clips.find((c) => c.id === 'c2b');
  assert.deepEqual([left.look.fade_in_s, left.look.fade_out_s], [0.2, undefined]);
  assert.deepEqual([right.look.fade_in_s, right.look.fade_out_s], [undefined, 0.3]);
  assert.deepEqual(
    right.look.keys.map((k) => k.at_s),
    [-1, 2],
  );
  assert.deepEqual(d.clips.find((c) => c.id === 'c5').mix, { fade_in_s: 1 });
  assert.deepEqual(d.clips.find((c) => c.id === 'c5b').mix, { fade_out_s: 1 });
  // page settings are checked for shape
  const p = doc();
  p.clips[0].page = { vars: { 'not a name': 1 }, inject: 'x', query: '?a', extra: 1 };
  const fields = checkDoc(p).map((e) => e.field);
  for (const f of [
    '/clips/0/page/vars/not a name',
    '/clips/0/page/inject',
    '/clips/0/page/query',
    '/clips/0/page/extra',
  ])
    assert.ok(fields.includes(f), f);
});

test('compile: a timeline becomes frames, picture, mix and mux jobs', async () => {
  const d = doc();
  d.render = {
    mix: { master: { loudness: { target_lufs: -16 } } },
    picture: { workers: 2 },
    mux: { audio_bitrate_k: 256 },
  };
  const p = await compile(d);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(
    p.stages.map((s) => [s.id, s.tool, s.after]),
    [
      ['frames:c2', 'media.ffmpeg', []],
      ['picture', 'picture.render', ['frames:c2']],
      ['mix', 'audio.mix', []],
      ['mux', 'media.mux', ['picture', 'mix']],
    ],
  );
  assert.deepEqual(p.output, { stage: 'mux', name: 'video.mp4' });
  assert.ok(p.warnings.some((w) => /c4.*slate/.test(w)));
  const frames = p.stages[0].input;
  assert.deepEqual(frames.args.slice(0, 2), ['-ss', '0.5']);
  assert.equal(frames.args[frames.args.indexOf('-frames:v') + 1], '90');
  const pic = p.stages[1].input;
  assert.equal(pic.workers, 2);
  assert.deepEqual(
    [pic.page, pic.fps, pic.width, pic.height, pic.from_s, pic.to_s],
    ['.mx/compositor/t.html', 30, 1280, 720, 0, 6],
  );
  const layers = pic.globals.MX_COMPOSITION.layers;
  assert.deepEqual(
    layers.map((l) => [l.id, l.kind, l.z, l.order]),
    [
      ['c1', 'page', 2, 0],
      ['c2', 'frames', 2, 1],
      ['c3', 'image', 3, 0],
      ['c4', 'slate', 3, 1],
    ],
  );
  const url = new URL(layers[0].url, 'http://x');
  assert.equal(url.pathname, '/w/films/a/scene.html');
  assert.equal(url.searchParams.get('mx_globals'), 'DATA:films/a/data.json');
  assert.equal(url.searchParams.get('mx_inject'), 'films/a/frag.html');
  assert.equal(url.searchParams.get('mx_vars'), encodeVars({ LABEL: 'hi' }));
  assert.equal(url.searchParams.get('cut'), '1');
  assert.equal(layers[0].sha256, 'x'.repeat(64), 'file hashes ride along in the input');
  assert.deepEqual(layers[1].frames, {
    stage: 'frames:c2',
    pattern: 'f-%06d.jpg',
    first: 'f-000001.jpg',
    t0: 0.5,
    fps: 30,
    count: 90,
  });
  const mix = p.stages[2].input;
  assert.equal(mix.duration_s, 6);
  assert.deepEqual(mix.master, { loudness: { target_lufs: -16 } });
  assert.deepEqual(mix.tracks[0].clips[0], {
    fade_in_s: 1,
    fade_out_s: 1,
    pan: -0.25,
    src: 'films/a/music.wav',
    at: 0,
    offset_s: 0,
    duration_s: 6,
    name: 'c5',
    gain_db: -6,
  });
  assert.equal(mix.tracks[0].name, 'a1');
  assert.equal(mix.tracks[0].fx, 'highpass=f=80');
  const mux = p.stages[3].input;
  assert.deepEqual(
    [mux.video, mux.audio, mux.audio_bitrate_k],
    ['stage:picture/picture.mp4', 'stage:mix/mix.wav', 256],
  );
});

test('compile: a section, overrides, a delivery, and what cannot be rendered', async () => {
  const d = doc();
  d.render = { deliver: { preset: 'web-720p' } };
  const p = await compile(d, { range: { from_s: 2, to_s: 5 }, overrides: { picture: { device_scale_factor: 0.5 } } });
  const pic = p.stages.find((s) => s.id === 'picture').input;
  assert.deepEqual([pic.from_s, pic.to_s, pic.device_scale_factor], [2, 5, 0.5]);
  const frames = p.stages.find((s) => s.id === 'frames:c2').input;
  assert.equal(frames.args[1], '0.5', 'the video clip starts inside the section');
  const clip = p.stages.find((s) => s.id === 'mix').input.tracks[0].clips[0];
  assert.deepEqual(
    [clip.at, clip.offset_s, clip.duration_s, clip.fade_in_s, clip.fade_out_s],
    [0, 2, 3, undefined, undefined],
  );
  const auto = p.stages.find((s) => s.id === 'mix').input.tracks[0].automation;
  assert.deepEqual(
    auto,
    [
      { at: 0, gain_db: -6 },
      { at: 2, gain_db: -12 },
    ],
    'automation moves with the section',
  );
  assert.equal(p.stages.find((s) => s.id === 'mix').input.duration_s, 3);
  const deliver = p.stages.find((s) => s.id === 'deliver');
  assert.deepEqual(
    [deliver.after, deliver.input.input, deliver.input.preset],
    [['mux'], 'stage:mux/video.mp4', 'web-720p'],
  );
  assert.deepEqual(p.output, { stage: 'deliver', name: 'video.mp4' });

  const audioOnly = doc();
  audioOnly.clips = audioOnly.clips.filter((c) => c.track === 'a1');
  const a = await compile(audioOnly);
  assert.deepEqual(
    a.stages.map((s) => s.id),
    ['mix'],
  );
  assert.deepEqual(a.output, { stage: 'mix', name: 'mix.wav' });

  const hidden = doc();
  hidden.tracks[1].hidden = true;
  const h = await compile(hidden);
  assert.ok(h.warnings.some((w) => /c1: track v1 is hidden/.test(w)));
  assert.ok(!h.stages.some((s) => s.id === 'frames:c2'));

  const empty = await compile({ ...doc(), clips: [] });
  assert.match(empty.errors[0].message, /nothing to render/);
  const badName = doc();
  badName.tracks[2].id = 'Music Track';
  badName.clips[4].track = 'Music Track';
  assert.ok((await compile(badName)).errors.some((e) => /mixer track name/.test(e.message)));
  const missing = await compile(doc(), {
    resolve: async (ref) => {
      if (ref.endsWith('.png')) throw new Error('no such file');
      return { rel: ref };
    },
  });
  assert.ok(missing.errors.some((e) => e.field === '/clips/2/src' && /no such file/.test(e.message)));
});

test('compositor: overlapping clips of one source get their own element; a later start is drawn on top', async () => {
  const vm = await import('node:vm');
  const window = {};
  vm.runInNewContext(readFileSync(path.join(ROOT, 'lib/browser/timeline/compositor.js'), 'utf8'), { window });
  const { chains, ranks, zIndex } = window.MXCompositor;
  const clips = [
    { id: 'a', track: 's', src: 'boom.wav', start_s: 0, dur_s: 2 },
    { id: 'b', track: 's', src: 'boom.wav', start_s: 1, dur_s: 2 }, // overlaps a: its own element
    { id: 'c', track: 's', src: 'boom.wav', start_s: 2, dur_s: 1 }, // a has ended: shares a's element
    { id: 'd', track: 's', src: 'hit.wav', start_s: 1, dur_s: 1 },
    { id: 'e', track: 'v', src: 'x.html', start_s: 0, dur_s: 9 },
  ];
  const keys = chains(clips, (c) => `${c.track}|${c.src}`);
  assert.deepEqual(
    clips.map((c) => keys.get(c)),
    ['s|boom.wav', 's|boom.wav#1', 's|boom.wav', 's|hit.wav', 'v|x.html'],
  );
  const r = ranks(clips);
  assert.deepEqual(
    clips.map((c) => r.get(c)),
    [0, 1, 3, 2, 0],
  );
  assert.ok(Number(zIndex(2, 0)) > Number(zIndex(1, 99999)), 'a higher track is above every clip of a lower one');
  assert.ok(Number(zIndex(1, 3)) > Number(zIndex(1, 2)));
});

test('compile: a pin that names no file is mixed or drawn as what it resolves to', async () => {
  const d = {
    format: 'timeline/1',
    tracks: [
      { id: 'v1', kind: 'picture' },
      { id: 'music', kind: 'audio' },
    ],
    clips: [
      { id: 'still', track: 'v1', start_s: 0, dur_s: 2, src: 'pin:show/poster' },
      { id: 'song', track: 'music', start_s: 0, dur_s: 2, src: 'pin:show/music' },
    ],
    markers: [],
  };
  const files = { 'pin:show/music': '.mx/jobs/j1/out/music.wav', 'pin:show/poster': '.mx/jobs/j2/out/poster.png' };
  const p = await compile(d, { resolve: async (ref) => ({ rel: files[ref], sha256: 'x' }) });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.warnings, []);
  const mix = p.stages.find((s) => s.id === 'mix').input;
  assert.deepEqual(
    mix.tracks.map((t) => [t.name, t.clips.map((c) => c.src)]),
    [['music', ['pin:show/music']]],
  );
  const layers = p.stages.find((s) => s.id === 'picture').input.globals.MX_COMPOSITION.layers;
  assert.deepEqual(
    layers.map((l) => [l.id, l.kind]),
    [['still', 'image']],
  );
});
