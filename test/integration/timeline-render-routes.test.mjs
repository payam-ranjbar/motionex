// A timeline's engine settings and renders through the real service: the schema the editor builds its forms from,
// settings checked against the tools' own schemas, the plan of jobs, a render that runs them, and the editor's files.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../../src/lib/config.mjs';
import { serve } from '../../src/server/main.mjs';
import { writeFixture } from '../helpers/fixtures.mjs';
import { needs } from '../helpers/needs.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';

test('timeline engine settings, plan and render over HTTP', needs('ffmpeg'), async (t) => {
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
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  };
  await writeFixture(ws, 'films/t/music.wav', { sine: { freq: 220, seconds: 4 } });
  await writeFixture(ws, 'films/t/hit.wav', { sine: { freq: 880, seconds: 0.5, amplitude_db: -12 } });

  // the schema the editor's forms come from
  const schema = await call('GET', '/v1/timelines/_schema');
  assert.equal(schema.status, 200);
  assert.equal(schema.body.format, 'timeline/1');
  assert.ok(schema.body.ops.includes('split_clip'));
  assert.deepEqual(schema.body.render_sections, ['picture', 'frames', 'mix', 'mux', 'deliver']);
  for (const k of ['timeline', 'track', 'clip', 'marker', 'page']) assert.ok(schema.body.core[k], k);
  const mixSlot = schema.body.slots['clip.mix'];
  assert.equal(mixSlot.tool, 'audio.mix');
  assert.ok(mixSlot.schema.properties.pan && !mixSlot.schema.properties.src);
  assert.ok(mixSlot.owned.src, 'owned fields are named with where they come from');

  const doc = {
    format: 'timeline/1',
    fps: 30,
    width: 640,
    height: 360,
    tracks: [
      { id: 'v1', kind: 'picture' },
      { id: 'a1', kind: 'audio', mix: { fx: 'highpass=f=60' } },
      { id: 'a2', kind: 'audio' },
    ],
    clips: [
      { id: 'm', track: 'a1', start_s: 0, dur_s: 4, src: 'films/t/music.wav', gain_db: -3, mix: { fade_out_s: 1 } },
      { id: 'h', track: 'a2', start_s: 1, dur_s: 0.5, src: 'films/t/hit.wav', mix: { pan: 0.5 } },
    ],
    markers: [],
    render: { mix: { master: { gain_db: -1 } } },
  };
  const put = await call('PUT', '/v1/timelines/t', { timeline: doc, author: 'agent:test' });
  assert.equal(put.status, 201, JSON.stringify(put.body));

  // engine settings are checked against the tools' schemas, with the field named
  const bad = await call('POST', '/v1/timelines/t/ops', {
    ops: [{ op: 'update_clip', id: 'h', merge: { mix: { pan: 3 } } }],
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.errors[0].field, '/clips/1/mix/pan');
  const badRender = await call('POST', '/v1/timelines/t/ops', {
    ops: [{ op: 'set', merge: { render: { mux: { shortest: 'x' } } } }],
  });
  assert.equal(badRender.status, 422);
  assert.match(badRender.body.errors[0].field, /^\/render\/mux/);
  const ok = await call('POST', '/v1/timelines/t/ops', {
    ops: [{ op: 'update_clip', id: 'h', merge: { mix: { fade_in_s: 0.01 } } }],
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(ok.body.timeline.clips[1].mix, { pan: 0.5, fade_in_s: 0.01 });

  // the plan: an audio-only timeline is one mix job
  const plan = await call('POST', '/v1/timelines/t/plan', {});
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  assert.deepEqual(
    plan.body.stages.map((s) => s.id),
    ['mix'],
  );
  assert.equal(plan.body.rev, 2);
  const mix = plan.body.stages[0].input;
  assert.deepEqual(mix.master, { gain_db: -1 });
  assert.deepEqual(
    mix.tracks.map((x) => x.name),
    ['a1', 'a2'],
  );
  assert.equal(mix.tracks[0].fx, 'highpass=f=60');
  const section = await call('POST', '/v1/timelines/t/plan', {
    from_s: 1,
    to_s: 3,
    overrides: { mix: { master: { gain_db: -6 } } },
  });
  assert.equal(section.body.stages[0].input.duration_s, 2);
  assert.deepEqual(section.body.stages[0].input.master, { gain_db: -6 });
  const badOverride = await call('POST', '/v1/timelines/t/plan', {
    overrides: { mix: { master: { gain_db: 'loud' } } },
  });
  assert.equal(badOverride.status, 200, 'a plan is a dry run: it lists what is wrong');
  assert.match(badOverride.body.errors[0].field, /^\/overrides\/mix/);
  assert.deepEqual(badOverride.body.stages, []);
  const badRange = await call('POST', '/v1/timelines/t/plan', { from_s: 3, to_s: 1 });
  assert.equal(badRange.body.errors[0].field, '/range');
  const refused = await call('POST', '/v1/timelines/t/render', { from_s: 3, to_s: 1 });
  assert.equal(refused.status, 422, 'a render refuses what its plan lists as wrong');
  assert.equal(refused.body.errors[0].field, '/range');
  assert.equal((await call('POST', '/v1/timelines/none/plan', {})).status, 404);

  // a render runs the plan's jobs and reports them
  const start = await call('POST', '/v1/timelines/t/render', { author: 'agent:test' });
  assert.equal(start.status, 202, JSON.stringify(start.body));
  assert.equal(start.headers.get('location'), `/v1/timelines/t/renders/${start.body.id}`);
  let rec = start.body;
  for (let i = 0; i < 120 && rec.status === 'running'; i++) {
    await new Promise((r) => setTimeout(r, 250));
    rec = (await call('GET', `/v1/timelines/t/renders/${rec.id}`)).body;
  }
  assert.equal(rec.status, 'succeeded', JSON.stringify(rec));
  assert.equal(rec.stages[0].status, 'succeeded');
  assert.match(rec.stages[0].job, /^job_/);
  assert.equal(rec.output.ref, `job:${rec.stages[0].job}/mix.wav`);
  const wav = await fetch(base + rec.output.url);
  assert.equal(wav.status, 200);
  assert.ok((await wav.arrayBuffer()).byteLength > 48000 * 4 * 3, 'about 4 s of stereo audio');
  const job = (await call('GET', `/v1/jobs/${rec.stages[0].job}`)).body;
  assert.match(job.label, /timeline t/);
  const list = await call('GET', '/v1/timelines/t/renders?limit=5');
  assert.deepEqual(
    list.body.renders.map((r) => r.id),
    [rec.id],
  );
  assert.equal((await call('GET', '/v1/timelines/t/renders/r_nope')).status, 404);
  const done = await call('POST', `/v1/timelines/t/renders/${rec.id}/cancel`);
  assert.equal(done.body.status, 'succeeded', 'cancelling a finished render changes nothing');

  // an empty timeline has nothing to render
  await call('PUT', '/v1/timelines/empty', { timeline: { ...doc, clips: [], render: undefined } });
  const empty = await call('POST', '/v1/timelines/empty/render', {});
  assert.equal(empty.status, 422);
  assert.match(JSON.stringify(empty.body.errors), /nothing to render/);

  // the editor's own files
  for (const [route, type] of [
    ['/ui/edit.js', /javascript/],
    ['/ui/schema-form.js', /javascript/],
    ['/_mx/lib/timeline/compositor.js', /javascript/],
  ]) {
    const r = await fetch(base + route);
    assert.equal(r.status, 200, route);
    assert.match(r.headers.get('content-type'), type, route);
  }
  assert.equal((await fetch(`${base}/ui/other.js`)).status, 404);
});

test('projects over HTTP: every project folder is listed, and its timeline is kept in it', async (t) => {
  const { mkdir, readFile, writeFile } = await import('node:fs/promises');
  const path = await import('node:path');
  const ws = await mkTmp();
  await mkdir(path.join(ws, 'projects', 'teaser'), { recursive: true });
  await mkdir(path.join(ws, 'projects', '_template'), { recursive: true });
  await writeFile(path.join(ws, 'projects', 'teaser', 'brief.md'), 'x');
  await writeFile(path.join(ws, 'projects', 'teaser', 'notes.md'), '# Teaser notes\n');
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
  let pj = (await call('GET', '/v1/projects')).body;
  assert.equal(pj.dir, 'projects');
  assert.deepEqual(
    pj.projects.map((p) => [p.id, p.title, p.timeline, p.file]),
    [['teaser', 'Teaser notes', null, 'projects/teaser/timeline.json']],
  );
  const doc = {
    format: 'timeline/1',
    tracks: [{ id: 'v1', kind: 'picture' }],
    clips: [{ id: 'c1', track: 'v1', start_s: 0, dur_s: 2, name: 'TITLE' }],
    markers: [],
  };
  const made = await call('PUT', '/v1/timelines/teaser', { timeline: doc, author: 'agent:t' });
  assert.equal(made.status, 201);
  assert.equal(made.body.file, 'projects/teaser/timeline.json');
  const file = path.join(ws, 'projects', 'teaser', 'timeline.json');
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), doc);
  // an agent edits the file; the next read has it, by "file"
  await writeFile(file, JSON.stringify({ ...doc, title: 'Teaser' }));
  const got = (await call('GET', '/v1/timelines/teaser')).body;
  assert.equal(got.rev, 2);
  assert.equal(got.updated_by, 'file');
  assert.equal(got.timeline.title, 'Teaser');
  pj = (await call('GET', '/v1/projects')).body;
  assert.equal(pj.projects[0].timeline.rev, 2);
  assert.equal(pj.projects[0].title, 'Teaser');
});
