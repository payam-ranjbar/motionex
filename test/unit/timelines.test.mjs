// The timeline store: revisions, conflicts, the log as the source of truth, undo, revert, subscribers, waiting.
import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { createTimelines } from '../../src/runner/timelines.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';

const doc = () => ({
  format: 'timeline/1',
  tracks: [{ id: 'v1', kind: 'picture' }],
  clips: [{ id: 'c1', track: 'v1', start_s: 0, dur_s: 4 }],
  markers: [],
});

const rejects = (p, code) => assert.rejects(p, (e) => e.code === code || assert.fail(`${e.code}: ${e.message}`));

test('create, edit with base_rev, conflicts, history', async (t) => {
  const dir = await mkTmp();
  t.after(() => rmTmp(dir));
  const tl = createTimelines({ stateDir: dir });
  await tl.open();

  const made = await tl.put('cut-a', doc(), { author: 'agent:editor' });
  assert.equal(made.created, true);
  assert.equal(made.rev, 1);
  await rejects(tl.put('cut-a', doc()), 'rev-conflict');
  await rejects(tl.put('Bad Name', doc()), 'invalid-request');

  const r2 = await tl.apply('cut-a', { ops: [{ op: 'split_clip', id: 'c1', at_s: 1 }], base_rev: 1, author: 'human' });
  assert.equal(r2.rev, 2);
  assert.deepEqual(r2.change.created, ['c2']);
  await rejects(tl.apply('cut-a', { ops: [{ op: 'remove_clip', id: 'c2' }], base_rev: 1 }), 'rev-conflict');
  await rejects(tl.apply('cut-a', { ops: [{ op: 'remove_clip', id: 'zz' }] }), 'invalid-request');
  await rejects(tl.apply('nope', { ops: [{ op: 'remove_clip', id: 'c1' }] }), 'not-found');

  const h = await tl.history('cut-a', { since: 1 });
  assert.deepEqual(
    h.batches.map((b) => [b.rev, b.author]),
    [[2, 'human']],
  );
  const list = await tl.list();
  assert.deepEqual(
    list.map((x) => [x.name, x.rev, x.clips]),
    [['cut-a', 2, 2]],
  );
});

test('undo steps back through changes; revert restores any revision', async (t) => {
  const dir = await mkTmp();
  t.after(() => rmTmp(dir));
  const tl = createTimelines({ stateDir: dir });
  await tl.open();
  await tl.put('cut', doc());
  await tl.apply('cut', { ops: [{ op: 'split_clip', id: 'c1', at_s: 1 }] }); // rev 2
  await tl.apply('cut', { ops: [{ op: 'remove_clip', id: 'c2' }] }); // rev 3

  const u1 = await tl.undo('cut', { author: 'human' }); // rev 4 = state of rev 2
  assert.equal(u1.change.undo_of, 3);
  assert.deepEqual(
    u1.timeline.clips.map((c) => c.id),
    ['c1', 'c2'],
  );
  const u2 = await tl.undo('cut'); // rev 5 = state of rev 1
  assert.equal(u2.change.undo_of, 2);
  assert.deepEqual(
    u2.timeline.clips.map((c) => [c.id, c.dur_s]),
    [['c1', 4]],
  );
  await rejects(tl.undo('cut'), 'invalid-request');

  const back = await tl.revert('cut', { to_rev: 3 });
  assert.equal(back.rev, 6);
  assert.deepEqual(
    back.timeline.clips.map((c) => [c.id, c.dur_s]),
    [['c1', 1]],
  );
});

test('the log is the source of truth: a stale snapshot is rebuilt, a torn line is ignored', async (t) => {
  const dir = await mkTmp();
  t.after(() => rmTmp(dir));
  const a = createTimelines({ stateDir: dir });
  await a.open();
  await a.put('cut', doc());
  await a.apply('cut', { ops: [{ op: 'update_clip', id: 'c1', set: { name: 'one' } }] });
  const folder = path.join(dir, 'timelines', 'cut');
  // A crash after the log line but before the snapshot: the snapshot says rev 1.
  const snap = JSON.parse(await readFile(path.join(folder, 'timeline.json'), 'utf8'));
  await writeFile(path.join(folder, 'timeline.json'), JSON.stringify({ ...snap, rev: 1 }));
  await appendFile(path.join(folder, 'log.jsonl'), '{"rev": 3, "ops": [');

  const b = createTimelines({ stateDir: dir });
  const got = await b.get('cut');
  assert.equal(got.rev, 2);
  assert.equal(got.timeline.clips[0].name, 'one');
});

test('subscribers hear every change; waitPast returns at the next revision or the time limit', async (t) => {
  const dir = await mkTmp();
  t.after(() => rmTmp(dir));
  const tl = createTimelines({ stateDir: dir });
  await tl.open();
  await tl.put('cut', doc());
  const heard = [];
  const stop = tl.subscribe('cut', (e) => heard.push([e.rev, e.change.author]));

  const waiting = tl.waitPast('cut', 1, 5000);
  await tl.apply('cut', { ops: [{ op: 'add_marker', marker: { at_s: 2 } }], author: 'agent:x' });
  const seen = await waiting;
  assert.equal(seen.rev, 2);
  stop();
  await tl.apply('cut', { ops: [{ op: 'remove_marker', id: 'm1' }] });
  assert.deepEqual(heard, [[2, 'agent:x']]);

  const started = Date.now();
  const idle = await tl.waitPast('cut', 3, 50);
  assert.equal(idle.rev, 3);
  assert.ok(Date.now() - started < 2000);

  const removed = await tl.remove('cut');
  assert.equal(removed.removed, true);
  await rejects(tl.get('cut'), 'not-found');
  assert.deepEqual(await tl.list(), []);
});

test('projects: each project folder has its timeline, kept in the folder and taken back in when edited', async (t) => {
  const { mkdir, readdir, stat } = await import('node:fs/promises');
  const { formatDoc } = await import('../../src/lib/timeline-doc.mjs');
  const ws = await mkTmp();
  t.after(() => rmTmp(ws));
  const P = path.join(ws, 'projects');
  for (const d of ['alpha', 'beta', '_template', 'Bad Name']) await mkdir(path.join(P, d), { recursive: true });
  await writeFile(path.join(P, 'alpha', 'BRIEF.md'), '# Alpha film\n\nA brief.\n');
  const tl = createTimelines({ stateDir: path.join(ws, '.mx'), projectsDir: P, workspace: ws });
  await tl.open();
  t.after(() => tl.close());
  const file = path.join(P, 'alpha', 'timeline.json');

  // Every folder is a project (not "_" or "." ones); the title comes from its brief until a timeline has one.
  let pj = await tl.projects();
  assert.equal(pj.dir, 'projects');
  assert.deepEqual(
    pj.projects.map((p) => [p.id, p.title, p.timeline, !!p.note]),
    [
      ['alpha', 'Alpha film', null, false],
      ['Bad Name', null, null, true],
      ['beta', null, null, false],
    ],
  );

  // A change writes the project file, one clip per line.
  const made = await tl.put('alpha', doc(), { author: 'agent:editor' });
  assert.equal(made.file, 'projects/alpha/timeline.json');
  assert.equal(await readFile(file, 'utf8'), formatDoc(doc()));
  await tl.apply('alpha', { ops: [{ op: 'split_clip', id: 'c1', at_s: 1 }], author: 'human' });
  assert.match(await readFile(file, 'utf8'), /\n {4}\{"id":"c2","track":"v1","start_s":1,"dur_s":3,"in_s":1\}/);

  // An edit of the file is taken in as a change by "file", and heard by whoever watches.
  const heard = [];
  const stop = tl.subscribe('alpha', (e) => heard.push(e));
  const edited = JSON.parse(await readFile(file, 'utf8'));
  edited.clips[1].start_s = 2;
  edited.clips[1].dur_s = 1.5;
  await writeFile(file, JSON.stringify(edited, null, 2));
  const v = await tl.get('alpha');
  assert.equal(v.rev, 3);
  assert.equal(v.updated_by, 'file');
  assert.equal(v.timeline.clips[1].start_s, 2);
  const h = await tl.history('alpha', { since: 2 });
  assert.equal(h.batches[0].note, 'edited as projects/alpha/timeline.json');
  assert.equal(await readFile(file, 'utf8'), formatDoc(v.timeline), 'written back in the file format');
  assert.equal(heard.at(-1).rev, 3);

  // An invalid edit is not taken in: the timeline stays, and the problem is reported (once).
  await writeFile(file, '{"format": "timeline/1", "tracks": [');
  const kept = await tl.get('alpha');
  assert.equal(kept.rev, 3);
  assert.match(kept.file_errors[0].message, /is not JSON/);
  assert.equal(heard.at(-1).file_problem.file, 'projects/alpha/timeline.json');
  const bad = doc();
  bad.clips[0].track = 'nope';
  await writeFile(file, JSON.stringify(bad));
  assert.equal((await tl.get('alpha')).file_errors[0].field, '/clips/0/track');
  stop();

  // A project with only the file (a fresh clone) has its timeline read from it.
  await writeFile(path.join(P, 'beta', 'timeline.json'), JSON.stringify({ ...doc(), title: 'Beta' }));
  pj = await tl.projects();
  const beta = pj.projects.find((p) => p.id === 'beta');
  assert.equal(beta.title, 'Beta');
  assert.equal(beta.timeline.rev, 1);
  assert.equal(beta.timeline.updated_by, 'file');
  assert.equal((await tl.history('beta')).batches[0].note, 'read from projects/beta/timeline.json');
  assert.ok((await tl.list()).some((x) => x.name === 'beta' && x.file === 'projects/beta/timeline.json'));

  // Removing a project's timeline moves its file aside too, so it is not read again.
  await writeFile(file, formatDoc(kept.timeline));
  await tl.remove('alpha');
  await assert.rejects(stat(file));
  const trash = await readdir(path.join(ws, '.mx', 'timelines', '.removed'));
  assert.ok(
    trash.some((f) => /^alpha-.*\.timeline\.json$/.test(f)),
    trash.join(', '),
  );
  await rejects(tl.get('alpha'), 'not-found');
  // a timeline that is not a project's has no file
  const other = await tl.put('loose-cut', doc());
  assert.equal(other.file, undefined);
});
