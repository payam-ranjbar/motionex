// Timelines through the real service: create, edit, conflict, long-poll for the next revision, the event stream an
// editor page listens to, undo and revert, and the editor page itself.
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { loadConfig } from '../../src/lib/config.mjs';
import { serve } from '../../src/server/main.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';

/** Read server-sent events until `count` have arrived. */
function readEvents(url, count) {
  return new Promise((resolve, reject) => {
    const events = [];
    const req = http.get(url, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`status ${res.statusCode}`));
      assert.match(res.headers['content-type'], /text\/event-stream/);
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buf += chunk;
        let cut = buf.indexOf('\n\n');
        while (cut >= 0) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const event = /^event: (.+)$/m.exec(block)?.[1];
          const data = /^data: (.+)$/m.exec(block)?.[1];
          if (event && data) events.push({ event, data: JSON.parse(data) });
          if (events.length >= count) {
            req.destroy();
            return resolve(events);
          }
          cut = buf.indexOf('\n\n');
        }
      });
    });
    req.on('error', (e) => (events.length >= count ? resolve(events) : reject(e)));
  });
}

test('timelines over HTTP: edit, conflict, wait, stream, undo, revert', async (t) => {
  const ws = await mkTmp();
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
    const res = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  const doc = {
    format: 'timeline/1',
    title: 'Teaser',
    fps: 30,
    width: 1920,
    height: 1080,
    tracks: [
      { id: 'v1', kind: 'picture' },
      { id: 'a1', kind: 'audio' },
    ],
    clips: [
      { id: 'c1', track: 'v1', start_s: 0, dur_s: 3, src: 'films/t/scene.html' },
      { id: 'c2', track: 'a1', start_s: 0, dur_s: 3, src: 'films/t/music.wav' },
    ],
    markers: [],
  };
  const made = await call('PUT', '/v1/timelines/teaser', doc);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.rev, 1);
  assert.equal(made.body.duration_s, 3);
  assert.equal((await call('PUT', '/v1/timelines/teaser', doc)).status, 409, 'replacing needs base_rev');

  const bad = await call('PUT', '/v1/timelines/other', {
    ...doc,
    clips: [{ id: 'x', track: 'v1', start_s: -1, dur_s: 1 }],
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.errors[0].field, '/clips/0/start_s');

  // The editor page opens the stream; an agent edits; the page hears it.
  const stream = readEvents(`${base}/v1/timelines/teaser/events`, 2);
  await new Promise((r) => setTimeout(r, 100));
  const edit = await call('POST', '/v1/timelines/teaser/ops', {
    ops: [{ op: 'split_clip', id: 'c1', at_s: 1.2 }],
    base_rev: 1,
    author: 'agent:editor',
    note: 'cut on the drum hit',
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal(edit.body.rev, 2);
  const events = await stream;
  assert.deepEqual(
    events.map((e) => [e.event, e.data.rev]),
    [
      ['timeline', 1],
      ['change', 2],
    ],
  );
  assert.equal(events[1].data.change.author, 'agent:editor');
  assert.deepEqual(events[1].data.change.created, ['c3']);
  assert.equal(events[1].data.timeline.clips.length, 3);

  // A stale writer is refused and told the current revision.
  const stale = await call('POST', '/v1/timelines/teaser/ops', { ops: [{ op: 'remove_clip', id: 'c3' }], base_rev: 1 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.type, 'urn:motionex:problem:rev-conflict');
  assert.equal(stale.body.rev, 2);

  // An agent waits for the human's next change.
  const waiting = call('GET', '/v1/timelines/teaser?since=2&wait=10');
  await new Promise((r) => setTimeout(r, 100));
  await call('POST', '/v1/timelines/teaser/ops', {
    ops: [{ op: 'update_track', id: 'v1', set: { locked: true } }],
    author: 'human',
  });
  const seen = await waiting;
  assert.equal(seen.body.rev, 3);
  assert.equal(seen.body.updated_by, 'human');
  const refused = await call('POST', '/v1/timelines/teaser/ops', { ops: [{ op: 'remove_clip', id: 'c3' }] });
  assert.equal(refused.status, 422);
  assert.match(refused.body.detail, /locked/);

  const undone = await call('POST', '/v1/timelines/teaser/undo', { author: 'human' });
  assert.equal(undone.body.change.undo_of, 3);
  assert.equal(undone.body.timeline.tracks[0].locked, undefined);
  const reverted = await call('POST', '/v1/timelines/teaser/revert', { to_rev: 1 });
  assert.equal(reverted.body.timeline.clips.length, 2);
  const history = await call('GET', '/v1/timelines/teaser/history?since=3');
  assert.deepEqual(
    history.body.batches.map((b) => b.rev),
    [4, 5],
  );

  const list = await call('GET', '/v1/timelines');
  assert.equal(list.body.timelines[0].name, 'teaser');
  const page = await fetch(`${base}/edit?t=teaser`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>motionex · edit<\/title>/);
  assert.equal((await call('GET', '/v1')).body.links.timelines, '/v1/timelines');
});
