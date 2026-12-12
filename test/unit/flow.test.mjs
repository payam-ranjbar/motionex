// The flow document: checking, what waits for what, and filling a step's input in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFlow, fillIn } from '../../src/lib/flow.mjs';

const FLOW = {
  name: 'teaser',
  vars: { bpm: 120, lines: [{ name: 'a', text: 'one' }] },
  steps: [
    {
      id: 'mix',
      tool: 'audio.mix',
      input: { tempo: { bpm: '${vars.bpm}' }, src: '${song/music.wav}', n: '${song.result.duration_s}' },
    },
    { id: 'song', tool: 'music.render', input: { song: 'song.strudel' } },
    { id: 'shots', tool: 'picture.stills', each: [0.5, 2], input: { times: ['${item}'], name: 'shot-${index}.png' } },
    { id: 'sheet', tool: 'image.contact-sheet', after: ['mix'], input: { images: '${shots.jobs}' } },
  ],
};

test('checkFlow: order follows the references, whatever order the steps are written in', () => {
  const r = checkFlow(FLOW);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(Object.fromEntries(r.steps.map((s) => [s.id, s.after.sort()])), {
    mix: ['song'],
    song: [],
    shots: [],
    sheet: ['mix', 'shots'],
  });
  assert.ok(r.order.indexOf('song') < r.order.indexOf('mix'));
  assert.equal(r.order.at(-1), 'sheet');
});

test('checkFlow: names what is wrong', () => {
  const bad = (doc) =>
    checkFlow(doc)
      .errors.map((e) => `${e.field} ${e.message}`)
      .join(' | ');
  assert.match(bad(null), /JSON object/);
  assert.match(bad({ steps: [] }), /at least one step/);
  assert.match(bad({ steps: [{ id: 'A', tool: 'x.y' }] }), /lower-case/);
  assert.match(
    bad({
      steps: [
        { id: 'a', tool: 'x.y' },
        { id: 'a', tool: 'x.y' },
      ],
    }),
    /used twice/,
  );
  assert.match(bad({ steps: [{ id: 'vars', tool: 'x.y' }] }), /reserved/);
  assert.match(bad({ steps: [{ id: 'a', tool: 'x.y', input: { f: '${b/out.wav}' } }] }), /no step "b"/);
  assert.match(bad({ steps: [{ id: 'a', tool: 'x.y', input: { f: '${item}' } }] }), /needs `each`/);
  assert.match(bad({ steps: [{ id: 'a', tool: 'x.y', input: { f: '${vars.nope}' } }] }), /no such value/);
  assert.match(bad({ steps: [{ id: 'a', tool: 'x.y', input: { f: '${a.result.x}' } }] }), /its own result/);
  assert.match(
    bad({
      steps: [
        { id: 'a', tool: 'x.y', input: { f: '${b.outputs}' } },
        { id: 'b', tool: 'x.y' },
      ],
    }),
    /\.result, \.results or \.jobs/,
  );
  assert.match(
    bad({
      steps: [
        { id: 'a', tool: 'x.y', after: ['b'] },
        { id: 'b', tool: 'x.y', input: { f: '${a}' } },
      ],
    }),
    /in a circle: a, b/,
  );
  assert.match(bad({ steps: [{ id: 'a', tool: 'x.y', when: true }] }), /unknown field/);
});

test('fillIn: typed values, text, job refs, lists', () => {
  const done = new Map([
    ['song', { jobs: ['job_1'], results: [{ duration_s: 12.5, markers: [{ id: 'drop', at_s: 4 }] }], each: false }],
    ['shots', { jobs: ['job_2', 'job_3'], results: [{ n: 1 }, { n: 2 }], each: true }],
  ]);
  const scope = { vars: FLOW.vars, done, item: { t: 2, name: 'b' }, index: 1 };
  assert.deepEqual(
    fillIn(
      {
        bpm: '${vars.bpm}',
        text: 'at ${vars.bpm} bpm, line ${vars.lines.0.name}',
        src: '${song/music.wav}',
        all: '${song}',
        drop: '${song.result.markers.0.at_s}',
        images: '${shots.jobs}',
        second: '${shots.jobs.1}',
        counts: '${shots.results}',
        item: '${item}',
        name: 'shot-${index}-${item.name}.png',
        plain: ['kept', 3, null, true],
      },
      scope,
    ),
    {
      bpm: 120,
      text: 'at 120 bpm, line a',
      src: 'job:job_1/music.wav',
      all: 'job:job_1',
      drop: 4,
      images: ['job:job_2', 'job:job_3'],
      second: 'job:job_3',
      counts: [{ n: 1 }, { n: 2 }],
      item: { t: 2, name: 'b' },
      name: 'shot-1-b.png',
      plain: ['kept', 3, null, true],
    },
  );
  assert.throws(() => fillIn('${shots/x.png}', scope), /several jobs/);
  assert.throws(() => fillIn('${song.result.nope}', scope), /has no value/);
  assert.throws(() => fillIn('a ${shots.jobs} b', scope), /longer string/);
  assert.throws(() => fillIn('${later}', scope), /has not finished/);
});
