// The timeline document and its operations: checks, ids, moves, trims, splits, locks, all-or-nothing batches.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, checkDoc, docDuration, emptyDoc, sourceKind, TimelineError } from '../../src/lib/timeline-doc.mjs';

const base = () => ({
  format: 'timeline/1',
  fps: 30,
  tracks: [
    { id: 'v1', kind: 'picture' },
    { id: 'a1', kind: 'audio', name: 'Music' },
  ],
  clips: [
    { id: 'c1', track: 'v1', start_s: 0, dur_s: 4, src: 'films/a/scene.html' },
    { id: 'c2', track: 'v1', start_s: 4, dur_s: 2, src: 'job:job_0123456789abcdef0123456789abcdef/shot.mp4' },
    { id: 'c3', track: 'a1', start_s: 0, dur_s: 6, src: 'pin:music/final#music.wav' },
  ],
  markers: [{ id: 'm1', at_s: 4, label: 'drop' }],
});

const fails = (fn, pattern) =>
  assert.throws(fn, (e) => {
    assert.ok(e instanceof TimelineError, e.message);
    assert.match(e.message, pattern);
    return true;
  });

test('a valid document has no errors; the length is the last clip end', () => {
  assert.deepEqual(checkDoc(base()), []);
  assert.deepEqual(checkDoc(emptyDoc()), []);
  assert.equal(docDuration(base()), 6);
  assert.equal(docDuration({ ...base(), duration_s: 9 }), 9);
});

test('checks name the field: unknown fields, refs, ids, missing tracks; overlaps are allowed', () => {
  const d = base();
  d.clips[0].colour = '#fff';
  d.clips[1].src = '../outside.mp4';
  const errors = checkDoc(d);
  const fields = errors.map((e) => e.field);
  assert.ok(fields.includes('/clips/0/colour'), JSON.stringify(errors));
  assert.ok(fields.includes('/clips/1/src'));

  // Ids and references between items are checked once every item is well formed.
  const dup = base();
  dup.clips.push({ id: 'c1', track: 'nope', start_s: 9, dur_s: 1 });
  const e2 = checkDoc(dup);
  assert.ok(
    e2.some((e) => e.field === '/clips/3/id' && /already used/.test(e.message)),
    JSON.stringify(e2),
  );
  assert.ok(e2.some((e) => e.field === '/clips/3/track' && /no track "nope"/.test(e.message)));

  // Clips on one track may overlap, as the engine allows (sounds are summed, a later picture is drawn on top).
  const o = base();
  o.clips[1].start_s = 3.5;
  assert.deepEqual(checkDoc(o), []);
  assert.match(checkDoc({ ...base(), format: 'x' })[0].message, /timeline\/1/);
});

test('moves, trims and markers; ids are generated and reported', () => {
  const r = applyOps(base(), [
    { op: 'update_clip', id: 'c2', set: { start_s: 5 } },
    { op: 'update_clip', id: 'c1', set: { in_s: 1, dur_s: 3.5 } },
    { op: 'add_clip', clip: { track: 'v1', start_s: 8, dur_s: 1, name: 'title card' } },
    { op: 'add_marker', marker: { at_s: 8 } },
  ]);
  assert.deepEqual(r.changed.sort(), ['c1', 'c2']);
  assert.deepEqual(r.created.sort(), ['c4', 'm2']);
  assert.equal(r.ops[2].clip.id, 'c4', 'the applied ops carry the generated id');
  assert.equal(r.doc.clips.find((c) => c.id === 'c2').start_s, 5);
  assert.equal(docDuration(r.doc), 9);
  assert.equal(base().clips[1].start_s, 4, 'the input document is not changed');
});

test('split_clip cuts at a time: the right part continues the source', () => {
  const r = applyOps(base(), [{ op: 'split_clip', id: 'c1', at_s: 1.5 }]);
  const [left, right] = r.doc.clips.filter((c) => c.track === 'v1');
  assert.deepEqual([left.id, left.start_s, left.dur_s], ['c1', 0, 1.5]);
  assert.deepEqual(
    [right.id, right.start_s, right.dur_s, right.in_s, right.src],
    ['c4', 1.5, 2.5, 1.5, 'films/a/scene.html'],
  );
  fails(() => applyOps(base(), [{ op: 'split_clip', id: 'c1', at_s: 4 }]), /must be inside the clip/);
});

test('a batch is all or nothing and is checked on its final state', () => {
  // Swap two clips in one batch.
  const r = applyOps(base(), [
    { op: 'update_clip', id: 'c1', set: { start_s: 2 } },
    { op: 'update_clip', id: 'c2', set: { start_s: 0 } },
  ]);
  assert.deepEqual(
    r.doc.clips.filter((c) => c.track === 'v1').map((c) => [c.id, c.start_s]),
    [
      ['c1', 2],
      ['c2', 0],
    ],
  );
  assert.equal(applyOps(base(), [{ op: 'update_clip', id: 'c2', set: { start_s: 1 } }]).doc.clips[1].start_s, 1);
  fails(() => applyOps(base(), [{ op: 'remove_clip', id: 'c9' }]), /no clip "c9"/);
  fails(() => applyOps(base(), [{ op: 'update_clip', id: 'c1', set: { start_s: null } }]), /required/);
  fails(() => applyOps(base(), [{ op: 'explode' }]), /must be one of/);
  fails(() => applyOps(base(), [{ op: 'remove_clip', id: 'c1', force: true }]), /\/ops\/0\/force: unknown field/);
});

test('a locked track refuses changes to its clips until it is unlocked', () => {
  const locked = applyOps(base(), [{ op: 'update_track', id: 'a1', set: { locked: true } }]).doc;
  fails(() => applyOps(locked, [{ op: 'update_clip', id: 'c3', set: { gain_db: -3 } }]), /track "a1" is locked/);
  fails(() => applyOps(locked, [{ op: 'remove_track', id: 'a1' }]), /locked/);
  const r = applyOps(locked, [
    { op: 'update_track', id: 'a1', set: { locked: false } },
    { op: 'update_clip', id: 'c3', set: { gain_db: -3 } },
  ]);
  assert.equal(r.doc.clips.find((c) => c.id === 'c3').gain_db, -3);
});

test('tracks: add, reorder, remove (with their clips); doc fields with set', () => {
  const r = applyOps(base(), [
    { op: 'add_track', track: { kind: 'picture', name: 'Titles' }, index: 0 },
    { op: 'remove_track', id: 'a1' },
    { op: 'set', fields: { width: 1080, height: 1920, grid: { bpm: 120 }, fps: null } },
  ]);
  assert.deepEqual(
    r.doc.tracks.map((t) => t.id),
    ['v2', 'v1'],
  );
  assert.deepEqual(r.removed.sort(), ['a1', 'c3']);
  assert.equal(r.doc.fps, undefined);
  assert.equal(r.doc.width, 1080);
  fails(() => applyOps(base(), [{ op: 'set', fields: { grid: { bpm: -1 } } }]), /bpm/);
  fails(() => applyOps(base(), [{ op: 'update_track', id: 'v1', set: { kind: 'audio' } }]), /cannot be changed/);
});

test('replace reports only what differs', () => {
  const next = base();
  next.clips[0].name = 'opening';
  const r = applyOps(base(), [{ op: 'replace', timeline: next }]);
  assert.deepEqual(r.changed.sort(), ['c1', 'timeline']);
});

test('source kinds from the extension', () => {
  assert.equal(sourceKind('a/b.html'), 'page');
  assert.equal(sourceKind('job:job_x/shot.MP4'), 'video');
  assert.equal(sourceKind('pin:still#frame.png'), 'image');
  assert.equal(sourceKind('a.wav'), 'audio');
  assert.equal(sourceKind(undefined), null);
});
