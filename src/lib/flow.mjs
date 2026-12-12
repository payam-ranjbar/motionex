// Flows: a list of jobs in one document, where a step's input may use what an earlier step made. The service runs
// the steps as ordinary jobs, in the order their references ask for and side by side where they do not depend on
// each other. This file is the document's grammar: checking it, finding what each step waits for, and filling a
// step's input in once those steps are done. No I/O.
//
//   { "name": "teaser", "project": "film-a", "vars": {"bpm": 120},
//     "steps": [
//       {"id": "song",  "tool": "music.render", "input": {"song": "song.strudel"}},
//       {"id": "shots", "tool": "picture.stills", "each": [0.5, 2, 4],
//                       "input": {"page": "scene.html", "times": ["${item}"]}},
//       {"id": "sheet", "tool": "image.contact-sheet", "input": {"images": "${shots.jobs}"}},
//       {"id": "mix",   "tool": "audio.mix", "input": {"tempo": {"bpm": "${vars.bpm}"},
//                       "tracks": [{"name": "music", "clips": [{"src": "${song/music.wav}", "at": 0}]}]}} ] }
//
// Inside any string of a step's `input` (and its `each`):
//   ${vars.<path>}            a value from the flow's `vars`
//   ${<step>}                 "job:<id>": the step's job (every output of it, where a list of files is taken)
//   ${<step>/<output>}        "job:<id>/<output>": one output file of the step
//   ${<step>.result.<path>}   a value from the step's result
//   ${<step>.jobs}            ["job:<id>", ...]: one per job of the step (an `each` step has several)
//   ${<step>.results}         the results of the step's jobs, as a list
//   ${item} ${item.<path>} ${index}   in a step with `each`: the current item and its position (from 0)
// A string that is exactly one ${...} becomes the value itself (a number stays a number, a list a list); inside a
// longer string the value is written into the text.

export const STEP_ID = /^[a-z][a-z0-9_-]{0,63}$/;
const RESERVED = new Set(['vars', 'item', 'index']);
const EXPR = /\$\{([^{}]+)\}/g;
const WHOLE = /^\$\{([^{}]+)\}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Parse the inside of ${...}. @returns {{head: string, output: string|null, path: string[]}|null} */
function parseExpr(text) {
  const t = text.trim();
  const slash = t.indexOf('/');
  if (slash > 0) {
    const head = t.slice(0, slash);
    return STEP_ID.test(head) && slash < t.length - 1 ? { head, output: t.slice(slash + 1), path: [] } : null;
  }
  const [head, ...path] = t.split('.');
  if (!(STEP_ID.test(head) || RESERVED.has(head)) || path.some((p) => p === '')) return null;
  return { head, output: null, path };
}

/** Every ${...} of every string in a value. @returns {{raw: string, expr: object|null}[]} */
function expressionsIn(value, out = []) {
  if (typeof value === 'string') {
    for (const m of value.matchAll(EXPR)) out.push({ raw: m[0], expr: parseExpr(m[1]) });
  } else if (Array.isArray(value)) {
    for (const v of value) expressionsIn(v, out);
  } else if (isObj(value)) {
    for (const v of Object.values(value)) expressionsIn(v, out);
  }
  return out;
}

/**
 * Check a flow document and work out what each step waits for.
 * @param {any} doc
 * @returns {{errors: {field: string, message: string}[], steps: {id: string, tool: string, after: string[]}[],
 *   order: string[]}} order: the step ids in an order that respects the waiting (empty when there are errors)
 */
export function checkFlow(doc) {
  const errors = [];
  const err = (field, message) => errors.push({ field, message });
  if (!isObj(doc))
    return { errors: [{ field: '', message: 'a flow is a JSON object with `steps`' }], steps: [], order: [] };
  for (const k of Object.keys(doc)) {
    if (!['name', 'project', 'vars', 'steps', 'on_error', 'note'].includes(k)) err(`/${k}`, 'unknown field');
  }
  if (doc.name !== undefined && typeof doc.name !== 'string') err('/name', 'must be a string');
  if (doc.note !== undefined && typeof doc.note !== 'string') err('/note', 'must be a string');
  if (doc.project !== undefined && doc.project !== null && typeof doc.project !== 'string')
    err('/project', 'must be a string');
  if (doc.vars !== undefined && !isObj(doc.vars)) err('/vars', 'must be an object');
  if (doc.on_error !== undefined && !['stop', 'continue'].includes(doc.on_error))
    err('/on_error', 'must be "stop" or "continue"');
  if (!Array.isArray(doc.steps) || doc.steps.length === 0) {
    err('/steps', 'must be a list with at least one step');
    return { errors, steps: [], order: [] };
  }
  if (doc.steps.length > 500) err('/steps', 'at most 500 steps');

  const ids = new Set();
  doc.steps.forEach((s, i) => {
    const at = `/steps/${i}`;
    if (!isObj(s)) {
      err(at, 'a step is an object {id, tool, input}');
      return;
    }
    for (const k of Object.keys(s)) {
      if (!['id', 'tool', 'input', 'each', 'after', 'cache', 'label', 'timeout_s'].includes(k))
        err(`${at}/${k}`, 'unknown field');
    }
    if (typeof s.id !== 'string' || !STEP_ID.test(s.id))
      err(`${at}/id`, 'must be lower-case letters, digits, - or _, starting with a letter');
    else if (RESERVED.has(s.id)) err(`${at}/id`, `"${s.id}" is a reserved word`);
    else if (ids.has(s.id)) err(`${at}/id`, `the id "${s.id}" is used twice`);
    else ids.add(s.id);
    if (typeof s.tool !== 'string' || s.tool === '') err(`${at}/tool`, 'must name a tool or a contract');
    if (s.input !== undefined && !isObj(s.input)) err(`${at}/input`, 'must be an object');
    if (s.each !== undefined && !Array.isArray(s.each) && !(typeof s.each === 'string' && WHOLE.test(s.each))) {
      err(`${at}/each`, 'must be a list, or one ${...} that gives a list');
    }
    if (Array.isArray(s.each) && s.each.length > 1000) err(`${at}/each`, 'at most 1000 items');
    if (s.after !== undefined && !(Array.isArray(s.after) && s.after.every((a) => typeof a === 'string'))) {
      err(`${at}/after`, 'must be a list of step ids');
    }
    if (s.cache !== undefined && !['auto', 'reuse', 'off'].includes(s.cache))
      err(`${at}/cache`, 'must be auto, reuse or off');
  });
  if (errors.length) return { errors, steps: [], order: [] };

  const steps = doc.steps.map((s, i) => {
    const after = new Set(s.after ?? []);
    for (const a of after) if (!ids.has(a)) err(`/steps/${i}/after`, `no step "${a}"`);
    for (const { raw, expr } of expressionsIn([s.input ?? {}, s.each ?? null])) {
      if (!expr) err(`/steps/${i}`, `${raw} is not a reference this flow understands`);
      else if (expr.head === 'vars') {
        if (lookup(doc.vars ?? {}, expr.path) === undefined)
          err(`/steps/${i}`, `${raw}: the flow's vars have no such value`);
      } else if (expr.head === 'item' || expr.head === 'index') {
        if (s.each === undefined) err(`/steps/${i}`, `${raw} needs \`each\` on the step`);
      } else if (!ids.has(expr.head)) err(`/steps/${i}`, `${raw}: no step "${expr.head}"`);
      else if (expr.head === s.id) err(`/steps/${i}`, `${raw}: a step cannot use its own result`);
      else {
        if (!expr.output && expr.path.length && !['result', 'results', 'jobs'].includes(expr.path[0])) {
          err(`/steps/${i}`, `${raw}: after the step id comes /<output>, .result, .results or .jobs`);
        }
        after.add(expr.head);
      }
    }
    return { id: s.id, tool: s.tool, after: [...after] };
  });
  if (errors.length) return { errors, steps: [], order: [] };

  // order, and a check for circles
  const order = [];
  const left = new Map(steps.map((s) => [s.id, s]));
  while (left.size) {
    const ready = [...left.values()].filter((s) => s.after.every((a) => !left.has(a)));
    if (!ready.length) {
      err('/steps', `these steps wait for each other in a circle: ${[...left.keys()].join(', ')}`);
      return { errors, steps: [], order: [] };
    }
    for (const s of ready) {
      order.push(s.id);
      left.delete(s.id);
    }
  }
  return { errors, steps, order };
}

/** Follow a path of keys (and list positions) into a value; undefined when it leads nowhere. */
function lookup(value, path) {
  let v = value;
  for (const key of path) {
    if (Array.isArray(v) && /^\d+$/.test(key)) v = v[Number(key)];
    else if (isObj(v) && Object.hasOwn(v, key)) v = v[key];
    else return undefined;
  }
  return v;
}

/**
 * Fill a value in: every ${...} is replaced by what it stands for.
 * @param {any} value a step's input (or its `each`)
 * @param {{vars: object, done: Map<string, {jobs: string[], results: any[], each: boolean}>, item?: any, index?: number}} scope
 *   done: the finished steps, by id (jobs: job ids)
 * @returns {any} a new value
 * @throws {Error & {code: 'flow-reference'}} when a reference has no value
 */
export function fillIn(value, scope) {
  const fail = (raw, why) => Object.assign(new Error(`${raw}: ${why}`), { code: 'flow-reference' });
  const meaning = (raw, inner) => {
    const e = parseExpr(inner);
    if (!e) throw fail(raw, 'not a reference this flow understands');
    let v;
    if (e.head === 'vars') v = lookup(scope.vars ?? {}, e.path);
    else if (e.head === 'item') v = lookup(scope.item, e.path);
    else if (e.head === 'index') v = scope.index;
    else {
      const step = scope.done.get(e.head);
      if (!step) throw fail(raw, `step "${e.head}" has not finished`);
      const one = () => {
        if (step.each)
          throw fail(
            raw,
            `step "${e.head}" has \`each\`, so it has several jobs: use \${${e.head}.jobs} or \${${e.head}.results}`,
          );
        return step.jobs[0];
      };
      if (e.output) v = `job:${one()}/${e.output}`;
      else if (!e.path.length) v = `job:${one()}`;
      else if (e.path[0] === 'jobs')
        v = lookup(
          step.jobs.map((j) => `job:${j}`),
          e.path.slice(1),
        );
      else if (e.path[0] === 'results') v = lookup(step.results, e.path.slice(1));
      else {
        one();
        v = lookup(step.results[0], e.path.slice(1));
      }
    }
    if (v === undefined) throw fail(raw, 'has no value');
    return v;
  };
  const walk = (v) => {
    if (typeof v === 'string') {
      const whole = WHOLE.exec(v);
      if (whole) return structuredClone(meaning(v, whole[1]));
      return v.replace(EXPR, (raw, inner) => {
        const x = meaning(raw, inner);
        if (x === null || typeof x === 'object')
          throw fail(raw, 'is not text or a number, so it cannot be written into a longer string');
        return String(x);
      });
    }
    if (Array.isArray(v)) return v.map(walk);
    if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value);
}
