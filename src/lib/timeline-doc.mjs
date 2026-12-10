// The editable timeline document (format "timeline/1") and the edit operations on it. Pure: no I/O, no clock.
// A timeline is tracks of clips on one time axis, the project's cut that a human and agents edit together. Picture
// tracks hold pages, videos, stills and placeholders (the first picture track in the list is drawn on top); audio
// tracks hold sound. Times are seconds. Clips on one track may overlap, as the engine allows: overlapping sounds all
// play (the mixer sums them), and on a picture track a clip that starts later is drawn over one that started earlier.
// A batch of operations is applied as a whole or not at all, and is checked on its final state.
//
// Engine settings ride on the items: `look` (how a picture clip is composed), `page` (globals, variables, fragments
// and query of a page clip), `mix` (the mixer's own clip and track fields) and `render` (the settings of every job a
// render runs). This module checks their shape only; their fields are checked against the engine's own tool schemas
// by the `engine` checker a caller passes in (see timeline-engine.mjs), so a field a tool gains is usable at once.

/** The document format this module reads and writes. */
export const FORMAT = 'timeline/1';
/** A timeline name: one URL segment. */
export const TIMELINE_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** An id of a track, clip or marker; unique in the document. */
export const ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/;
const GLOBAL_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const EPS = 1e-6;

export const TRACK_KINDS = Object.freeze(['picture', 'audio']);
const DOC_FIELDS = [
  'format',
  'title',
  'project',
  'fps',
  'width',
  'height',
  'duration_s',
  'grid',
  'background',
  'render',
  'meta',
  'tracks',
  'clips',
  'markers',
];
const SETTABLE_DOC = [
  'title',
  'project',
  'fps',
  'width',
  'height',
  'duration_s',
  'grid',
  'background',
  'render',
  'meta',
];
/** The render sections: one per kind of job a render runs. */
export const RENDER_SECTIONS = Object.freeze(['picture', 'frames', 'mix', 'mux', 'deliver']);
const TRACK_FIELDS = ['id', 'kind', 'name', 'muted', 'hidden', 'locked', 'gain_db', 'mix'];
const CLIP_FIELDS = [
  'id',
  'track',
  'start_s',
  'dur_s',
  'in_s',
  'src',
  'name',
  'note',
  'gain_db',
  'color',
  'look',
  'page',
  'mix',
];
const PAGE_FIELDS = ['globals', 'vars', 'inject', 'query'];
/** At most this many bytes of JSON in a page clip's `vars` (they travel in the page URL). */
export const VARS_MAX_BYTES = 8192;
const MARKER_FIELDS = ['id', 'at_s', 'label', 'color'];
const REQUIRED = { track: ['id', 'kind'], clip: ['id', 'track', 'start_s', 'dur_s'], marker: ['id', 'at_s'] };

/** Round a time to the microsecond, so sums of floats stay comparable. */
export const roundTime = (x) => Math.round(x * 1e6) / 1e6;

/** An operation or document error: `field` is a JSON pointer into the request. */
export class TimelineError extends Error {
  /** @param {{field: string, message: string}[]} errors */
  constructor(errors) {
    super(errors.map((e) => `${e.field}: ${e.message}`).join('; '));
    this.name = 'TimelineError';
    this.errors = errors;
  }
}

/**
 * A document as the text of a file: one track, clip or marker per line, so a change reads well in a diff, and the
 * other fields indented. JSON.parse gives the document back.
 * @param {object} doc
 * @returns {string}
 */
export function formatDoc(doc) {
  const NL = '\n';
  const keys = Object.keys(doc);
  const lines = ['{'];
  keys.forEach((k, i) => {
    const v = doc[k];
    const comma = i < keys.length - 1 ? ',' : '';
    if (Array.isArray(v) && (k === 'tracks' || k === 'clips' || k === 'markers') && v.length) {
      lines.push(`  ${JSON.stringify(k)}: [`);
      for (const [j, x] of v.entries()) lines.push(`    ${JSON.stringify(x)}${j < v.length - 1 ? ',' : ''}`);
      lines.push(`  ]${comma}`);
    } else lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v, null, 2).split(NL).join(`${NL}  `)}${comma}`);
  });
  lines.push('}');
  return `${lines.join(NL)}${NL}`;
}

/** A new, empty document. */
export function emptyDoc() {
  return { format: FORMAT, tracks: [], clips: [], markers: [] };
}

/** Where a clip ends on the timeline. */
export const clipEnd = (c) => roundTime(c.start_s + c.dur_s);

/** The length of the cut: duration_s when set, else the end of the last clip or marker. */
export function docDuration(doc) {
  if (typeof doc.duration_s === 'number') return doc.duration_s;
  let end = 0;
  for (const c of doc.clips) end = Math.max(end, clipEnd(c));
  for (const m of doc.markers) end = Math.max(end, m.at_s);
  return roundTime(end);
}

/** What a source is, from its extension: page, video, image, audio, or null for a placeholder. */
export function sourceKind(src) {
  if (typeof src !== 'string') return null;
  // pin:<name>#<output>: the output name carries the extension.
  const p = (src.startsWith('pin:') && src.includes('#') ? src.slice(src.indexOf('#') + 1) : src).toLowerCase();
  if (/\.html?$/.test(p)) return 'page';
  if (/\.(mp4|webm|mov|mkv|m4v)$/.test(p)) return 'video';
  if (/\.(png|jpe?g|webp|gif|avif|svg)$/.test(p)) return 'image';
  if (/\.(wav|mp3|flac|ogg|opus|m4a|aac)$/.test(p)) return 'audio';
  return 'file';
}

// ---------------------------------------------------------------------------------------------------------------
// Checking a document

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** The UTF-8 size of a value as JSON. */
const jsonBytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** A ref as tools take it: a workspace path, job:<id>/<output> or pin:<name>[#output]. Shape only. */
export function refProblem(v) {
  if (typeof v !== 'string' || v === '' || v.length > 1024) return 'must be a ref (a workspace path, job:… or pin:…)';
  if (v.startsWith('job:')) return /^job:job_[0-9a-f]{32}\/[\w.-]+(\/[\w.-]+)*$/.test(v) ? null : 'is not a job ref';
  if (v.startsWith('pin:')) return /^pin:[a-z0-9][a-z0-9._/-]{0,127}(#[\w./-]+)?$/.test(v) ? null : 'is not a pin ref';
  if (v.startsWith('/') || v.includes('\\') || /^[a-zA-Z]:/.test(v) || v.split('/').includes('..')) {
    return 'must be a workspace-relative path';
  }
  return null;
}

function checkFields(obj, allowed, at, errors) {
  for (const k of Object.keys(obj))
    if (!allowed.includes(k)) errors.push({ field: `${at}/${k}`, message: 'unknown field' });
}

function checkOptional(obj, at, errors, spec) {
  for (const [k, test, message] of spec) {
    if (obj[k] !== undefined && !test(obj[k])) errors.push({ field: `${at}/${k}`, message });
  }
}

const TEXT = (max) => [
  (v) => typeof v === 'string' && v.length <= max,
  `must be a string of at most ${max} characters`,
];
const BOOL = [(v) => typeof v === 'boolean', 'must be true or false'];
const GAIN = [(v) => isNum(v) && v >= -120 && v <= 24, 'must be a number of dB between -120 and 24'];
const HEX = [(v) => typeof v === 'string' && COLOR.test(v), 'must be a colour like #c2410c'];

function checkTrack(t, at, errors) {
  if (!isObj(t)) return errors.push({ field: at, message: 'must be an object' });
  checkFields(t, TRACK_FIELDS, at, errors);
  for (const k of REQUIRED.track) if (t[k] === undefined) errors.push({ field: `${at}/${k}`, message: 'is required' });
  if (t.id !== undefined && !(typeof t.id === 'string' && ITEM_ID.test(t.id)))
    errors.push({ field: `${at}/id`, message: 'must match [A-Za-z0-9_-]{1,64}' });
  if (t.kind !== undefined && !TRACK_KINDS.includes(t.kind))
    errors.push({ field: `${at}/kind`, message: `must be one of ${TRACK_KINDS.join(', ')}` });
  checkOptional(t, at, errors, [
    ['name', ...TEXT(200)],
    ['muted', ...BOOL],
    ['hidden', ...BOOL],
    ['locked', ...BOOL],
    ['gain_db', ...GAIN],
    ['mix', isObj, 'must be an object of audio.mix track fields'],
  ]);
}

/** `page`: how a page clip is loaded: JSON-file globals, inline variables, HTML fragments, a query string. */
function checkPage(p, at, errors) {
  if (!isObj(p)) return errors.push({ field: at, message: 'must be an object {globals?, vars?, inject?, query?}' });
  checkFields(p, PAGE_FIELDS, at, errors);
  for (const k of ['globals', 'vars']) {
    if (p[k] === undefined) continue;
    if (!isObj(p[k])) {
      errors.push({ field: `${at}/${k}`, message: `must be an object {NAME: ${k === 'globals' ? 'ref' : 'value'}}` });
      continue;
    }
    for (const [name, v] of Object.entries(p[k])) {
      if (!GLOBAL_NAME.test(name)) errors.push({ field: `${at}/${k}/${name}`, message: 'is not a JavaScript name' });
      if (k === 'globals') {
        const why = refProblem(v);
        if (why) errors.push({ field: `${at}/globals/${name}`, message: why });
      }
    }
  }
  if (isObj(p.vars) && jsonBytes(p.vars) > VARS_MAX_BYTES)
    errors.push({
      field: `${at}/vars`,
      message: `must be at most ${VARS_MAX_BYTES} bytes of JSON; use globals (a file)`,
    });
  if (p.inject !== undefined) {
    if (!Array.isArray(p.inject) || p.inject.length > 20)
      errors.push({ field: `${at}/inject`, message: 'must be a list of at most 20 refs' });
    else
      p.inject.forEach((v, i) => {
        const why = refProblem(v);
        if (why) errors.push({ field: `${at}/inject/${i}`, message: why });
      });
  }
  if (p.query !== undefined && !(typeof p.query === 'string' && p.query.length <= 2000 && !p.query.startsWith('?')))
    errors.push({ field: `${at}/query`, message: 'must be a query string without the "?", at most 2000 characters' });
}

function checkClip(c, at, errors) {
  if (!isObj(c)) return errors.push({ field: at, message: 'must be an object' });
  checkFields(c, CLIP_FIELDS, at, errors);
  for (const k of REQUIRED.clip) if (c[k] === undefined) errors.push({ field: `${at}/${k}`, message: 'is required' });
  if (c.id !== undefined && !(typeof c.id === 'string' && ITEM_ID.test(c.id)))
    errors.push({ field: `${at}/id`, message: 'must match [A-Za-z0-9_-]{1,64}' });
  if (c.track !== undefined && typeof c.track !== 'string')
    errors.push({ field: `${at}/track`, message: 'must be a track id' });
  checkOptional(c, at, errors, [
    ['start_s', (v) => isNum(v) && v >= 0, 'must be a number of seconds, 0 or more'],
    ['dur_s', (v) => isNum(v) && v > 0, 'must be a number of seconds above 0'],
    ['in_s', (v) => isNum(v) && v >= 0, 'must be a number of seconds, 0 or more'],
    ['name', ...TEXT(200)],
    ['note', ...TEXT(4000)],
    ['gain_db', ...GAIN],
    ['color', ...HEX],
    ['look', isObj, 'must be an object (how the clip is composed: fit, opacity, position, fades, ...)'],
    ['mix', isObj, 'must be an object of audio.mix clip fields'],
  ]);
  if (c.src !== undefined) {
    const why = refProblem(c.src);
    if (why) errors.push({ field: `${at}/src`, message: why });
  }
  if (c.page !== undefined) checkPage(c.page, `${at}/page`, errors);
}

function checkMarker(m, at, errors) {
  if (!isObj(m)) return errors.push({ field: at, message: 'must be an object' });
  checkFields(m, MARKER_FIELDS, at, errors);
  for (const k of REQUIRED.marker) if (m[k] === undefined) errors.push({ field: `${at}/${k}`, message: 'is required' });
  if (m.id !== undefined && !(typeof m.id === 'string' && ITEM_ID.test(m.id)))
    errors.push({ field: `${at}/id`, message: 'must match [A-Za-z0-9_-]{1,64}' });
  checkOptional(m, at, errors, [
    ['at_s', (v) => isNum(v) && v >= 0, 'must be a number of seconds, 0 or more'],
    ['label', ...TEXT(200)],
    ['color', ...HEX],
  ]);
}

function checkDocFields(doc, at, errors) {
  checkOptional(doc, at, errors, [
    ['title', ...TEXT(200)],
    ['project', ...TEXT(128)],
    ['fps', (v) => isNum(v) && v > 0 && v <= 240, 'must be a frame rate above 0 and at most 240'],
    ['width', (v) => Number.isInteger(v) && v >= 16 && v <= 8192, 'must be a whole number of pixels, 16 to 8192'],
    ['height', (v) => Number.isInteger(v) && v >= 16 && v <= 8192, 'must be a whole number of pixels, 16 to 8192'],
    ['duration_s', (v) => isNum(v) && v >= 0, 'must be a number of seconds, 0 or more'],
    ['meta', isObj, 'must be an object (free-form notes for agents)'],
    ['background', ...HEX],
  ]);
  if (doc.render !== undefined) {
    if (!isObj(doc.render))
      errors.push({ field: `${at}/render`, message: `must be an object {${RENDER_SECTIONS.join(', ')}}` });
    else {
      checkFields(doc.render, RENDER_SECTIONS, `${at}/render`, errors);
      for (const [k, v] of Object.entries(doc.render))
        if (!isObj(v)) errors.push({ field: `${at}/render/${k}`, message: 'must be an object of settings' });
    }
  }
  if (doc.grid !== undefined) {
    const g = doc.grid;
    if (!isObj(g)) errors.push({ field: `${at}/grid`, message: 'must be {bpm, beats_per_bar?, offset_s?}' });
    else {
      checkFields(g, ['bpm', 'beats_per_bar', 'offset_s'], `${at}/grid`, errors);
      if (!(isNum(g.bpm) && g.bpm > 0 && g.bpm <= 1000))
        errors.push({ field: `${at}/grid/bpm`, message: 'must be beats per minute above 0' });
      checkOptional(g, `${at}/grid`, errors, [
        ['beats_per_bar', (v) => Number.isInteger(v) && v > 0 && v <= 64, 'must be a whole number 1 to 64'],
        ['offset_s', isNum, 'must be a number of seconds'],
      ]);
    }
  }
}

/**
 * Every problem with a document: shapes, unknown fields, ids, references between items, and,
 * when `opts.engine` is given, the engine settings (it is called last, on a document that is otherwise valid).
 * @param {unknown} doc
 * @param {string} [at] JSON pointer prefix for the errors
 * @param {{engine?: (doc: object, at: string) => {field: string, message: string}[]}} [opts]
 * @returns {{field: string, message: string}[]}
 */
export function checkDoc(doc, at = '', opts = {}) {
  const errors = [];
  if (!isObj(doc)) return [{ field: at || '/', message: 'must be an object' }];
  checkFields(doc, DOC_FIELDS, at, errors);
  if (doc.format !== FORMAT) errors.push({ field: `${at}/format`, message: `must be "${FORMAT}"` });
  checkDocFields(doc, at, errors);
  for (const k of ['tracks', 'clips', 'markers']) {
    if (!Array.isArray(doc[k])) errors.push({ field: `${at}/${k}`, message: 'must be an array' });
  }
  if (errors.length) return errors;

  for (const [i, t] of doc.tracks.entries()) checkTrack(t, `${at}/tracks/${i}`, errors);
  for (const [i, c] of doc.clips.entries()) checkClip(c, `${at}/clips/${i}`, errors);
  for (const [i, m] of doc.markers.entries()) checkMarker(m, `${at}/markers/${i}`, errors);
  if (errors.length) return errors;

  const seen = new Map();
  const note = (item, where) => {
    if (seen.has(item.id))
      errors.push({ field: `${where}/id`, message: `"${item.id}" is already used by ${seen.get(item.id)}` });
    else seen.set(item.id, where);
  };
  for (const [i, t] of doc.tracks.entries()) note(t, `${at}/tracks/${i}`);
  for (const [i, c] of doc.clips.entries()) note(c, `${at}/clips/${i}`);
  for (const [i, m] of doc.markers.entries()) note(m, `${at}/markers/${i}`);

  const tracks = new Map(doc.tracks.map((t) => [t.id, t]));
  doc.clips.forEach((c, i) => {
    if (!tracks.has(c.track))
      errors.push({ field: `${at}/clips/${i}/track`, message: `there is no track "${c.track}"` });
  });
  if (!errors.length && opts.engine) errors.push(...opts.engine(doc, at));
  return errors;
}

/**
 * JSON Merge Patch (RFC 7386): objects merge key by key, `null` removes a key, anything else replaces.
 * @returns {unknown} a new value; neither argument is changed
 */
export function mergePatch(target, patch) {
  if (!isObj(patch)) return structuredClone(patch);
  const out = isObj(target) ? structuredClone(target) : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Operations

/** The next free id with a prefix: c1, c2, ... (deterministic, so a replayed log gives the same ids). */
function nextId(doc, prefix) {
  let n = 0;
  const re = new RegExp(`^${prefix}(\\d+)$`);
  for (const list of [doc.tracks, doc.clips, doc.markers]) {
    for (const item of list) {
      const m = re.exec(item.id);
      if (m) n = Math.max(n, Number(m[1]));
    }
  }
  return `${prefix}${n + 1}`;
}

const roundTimes = (obj, keys) => {
  for (const k of keys) if (typeof obj[k] === 'number') obj[k] = roundTime(obj[k]);
  return obj;
};

/** Apply `set` to an item: null removes an optional field; required fields cannot be removed. */
function setFields(item, set, allowed, required, at) {
  if (!isObj(set)) throw new TimelineError([{ field: `${at}/set`, message: 'must be an object of fields' }]);
  for (const [k, v] of Object.entries(set)) {
    if (!allowed.includes(k) || k === 'id')
      throw new TimelineError([
        { field: `${at}/set/${k}`, message: k === 'id' ? 'cannot be changed' : 'unknown field' },
      ]);
    if (v === null) {
      if (required.includes(k))
        throw new TimelineError([{ field: `${at}/set/${k}`, message: 'is required and cannot be removed' }]);
      delete item[k];
    } else item[k] = v;
  }
}

/** Apply a merge patch to an item: like `set`, but nested objects (look, mix, page) merge instead of replacing. */
function mergeFields(item, merge, allowed, required, at) {
  if (!isObj(merge))
    throw new TimelineError([{ field: `${at}/merge`, message: 'must be an object (a JSON merge patch)' }]);
  for (const [k, v] of Object.entries(merge)) {
    if (!allowed.includes(k) || k === 'id')
      throw new TimelineError([
        { field: `${at}/merge/${k}`, message: k === 'id' ? 'cannot be changed' : 'unknown field' },
      ]);
    if (v === null) {
      if (required.includes(k))
        throw new TimelineError([{ field: `${at}/merge/${k}`, message: 'is required and cannot be removed' }]);
      delete item[k];
    } else item[k] = mergePatch(item[k], v);
  }
}

/** The operations and their fields (beyond "op"). */
const OPS = {
  set: ['fields', 'merge'],
  replace: ['timeline'],
  add_track: ['track', 'index'],
  update_track: ['id', 'set', 'merge', 'index'],
  remove_track: ['id'],
  add_clip: ['clip'],
  update_clip: ['id', 'set', 'merge'],
  remove_clip: ['id'],
  split_clip: ['id', 'at_s', 'new_id'],
  add_marker: ['marker'],
  update_marker: ['id', 'set', 'merge'],
  remove_marker: ['id'],
};
export const OP_NAMES = Object.freeze(Object.keys(OPS));

/**
 * Apply a batch of operations to a document. Returns a new document; the input is not changed.
 * `ops` in the result are the operations as applied, with every generated id filled in, so replaying them on the
 * same document gives the same result.
 * @param {object} doc a valid document
 * @param {object[]} ops
 * @param {{engine?: (doc: object, at: string) => {field: string, message: string}[]}} [opts] checks the engine
 *   settings of the final state (not passed on replay, so a log stays readable when a tool's schema changes)
 * @returns {{doc: object, ops: object[], changed: string[], created: string[], removed: string[]}}
 */
export function applyOps(doc, ops, opts = {}) {
  if (!Array.isArray(ops) || ops.length === 0)
    throw new TimelineError([{ field: '/ops', message: 'must be a non-empty array' }]);
  if (ops.length > 1000) throw new TimelineError([{ field: '/ops', message: 'at most 1000 operations in one batch' }]);
  let d = structuredClone(doc);
  const touched = new Set();
  const applied = [];

  const trackOf = (id, at) => {
    const t = d.tracks.find((x) => x.id === id);
    if (!t) throw new TimelineError([{ field: at, message: `there is no track "${id}"` }]);
    return t;
  };
  const itemOf = (list, id, what, at) => {
    const ix = d[list].findIndex((x) => x.id === id);
    if (ix < 0) throw new TimelineError([{ field: at, message: `there is no ${what} "${id}"` }]);
    return ix;
  };
  const unlocked = (trackId, at) => {
    const t = d.tracks.find((x) => x.id === trackId);
    if (t?.locked) throw new TimelineError([{ field: at, message: `track "${trackId}" is locked; unlock it first` }]);
  };
  const idFree = (id, at) => {
    if (typeof id !== 'string' || !ITEM_ID.test(id))
      throw new TimelineError([{ field: at, message: 'must match [A-Za-z0-9_-]{1,64}' }]);
    if ([...d.tracks, ...d.clips, ...d.markers].some((x) => x.id === id))
      throw new TimelineError([{ field: at, message: `"${id}" is already used` }]);
  };
  const checkItem = (fn, item, at) => {
    const errors = [];
    fn(item, at, errors);
    if (errors.length) throw new TimelineError(errors);
  };

  ops.forEach((raw, i) => {
    const at = `/ops/${i}`;
    if (!isObj(raw) || typeof raw.op !== 'string' || !OPS[raw.op]) {
      throw new TimelineError([{ field: `${at}/op`, message: `must be one of ${OP_NAMES.join(', ')}` }]);
    }
    for (const k of Object.keys(raw)) {
      if (k !== 'op' && !OPS[raw.op].includes(k))
        throw new TimelineError([{ field: `${at}/${k}`, message: 'unknown field' }]);
    }
    const op = structuredClone(raw);
    switch (op.op) {
      case 'set': {
        if (op.fields === undefined && op.merge === undefined)
          throw new TimelineError([{ field: `${at}/fields`, message: 'give fields or merge' }]);
        if (op.fields !== undefined && !isObj(op.fields))
          throw new TimelineError([{ field: `${at}/fields`, message: 'must be an object' }]);
        for (const [k, v] of Object.entries(op.fields ?? {})) {
          if (!SETTABLE_DOC.includes(k))
            throw new TimelineError([{ field: `${at}/fields/${k}`, message: 'cannot be set' }]);
          if (v === null) delete d[k];
          else d[k] = v;
        }
        if (op.merge !== undefined) mergeFields(d, op.merge, SETTABLE_DOC, [], at);
        const errors = [];
        checkDocFields(d, `${at}/fields`, errors);
        if (errors.length) throw new TimelineError(errors);
        touched.add('timeline');
        break;
      }
      case 'replace': {
        const errors = checkDoc(op.timeline, `${at}/timeline`, opts);
        if (errors.length) throw new TimelineError(errors);
        const old = new Map([...d.tracks, ...d.clips, ...d.markers].map((x) => [x.id, JSON.stringify(x)]));
        d = structuredClone(op.timeline);
        for (const x of [...d.tracks, ...d.clips, ...d.markers])
          if (old.get(x.id) !== JSON.stringify(x)) touched.add(x.id);
        touched.add('timeline');
        break;
      }
      case 'add_track': {
        const t = isObj(op.track) ? op.track : {};
        if (t.id === undefined) t.id = nextId(d, t.kind === 'audio' ? 'a' : 'v');
        idFree(t.id, `${at}/track/id`);
        checkItem(checkTrack, t, `${at}/track`);
        const index = op.index ?? d.tracks.length;
        if (!Number.isInteger(index) || index < 0 || index > d.tracks.length)
          throw new TimelineError([{ field: `${at}/index`, message: `must be 0 to ${d.tracks.length}` }]);
        d.tracks.splice(index, 0, t);
        op.track = t;
        touched.add(t.id);
        break;
      }
      case 'update_track': {
        const t = trackOf(op.id, `${at}/id`);
        if (op.set !== undefined) {
          if (isObj(op.set) && 'kind' in op.set && op.set.kind !== t.kind)
            throw new TimelineError([{ field: `${at}/set/kind`, message: 'cannot be changed; add a new track' }]);
          setFields(t, op.set, TRACK_FIELDS, REQUIRED.track, at);
          checkItem(checkTrack, t, `${at}/set`);
        }
        if (op.merge !== undefined) {
          if (isObj(op.merge) && 'kind' in op.merge && op.merge.kind !== t.kind)
            throw new TimelineError([{ field: `${at}/merge/kind`, message: 'cannot be changed; add a new track' }]);
          mergeFields(t, op.merge, TRACK_FIELDS, REQUIRED.track, at);
          checkItem(checkTrack, t, `${at}/merge`);
        }
        if (op.index !== undefined) {
          if (!Number.isInteger(op.index) || op.index < 0 || op.index >= d.tracks.length)
            throw new TimelineError([{ field: `${at}/index`, message: `must be 0 to ${d.tracks.length - 1}` }]);
          d.tracks.splice(d.tracks.indexOf(t), 1);
          d.tracks.splice(op.index, 0, t);
        }
        touched.add(t.id);
        break;
      }
      case 'remove_track': {
        const t = trackOf(op.id, `${at}/id`);
        unlocked(t.id, `${at}/id`);
        for (const c of d.clips.filter((x) => x.track === t.id)) touched.add(c.id);
        d.clips = d.clips.filter((x) => x.track !== t.id);
        d.tracks = d.tracks.filter((x) => x !== t);
        touched.add(t.id);
        break;
      }
      case 'add_clip': {
        const c = isObj(op.clip) ? op.clip : {};
        if (c.id === undefined) c.id = nextId(d, 'c');
        idFree(c.id, `${at}/clip/id`);
        checkItem(checkClip, c, `${at}/clip`);
        trackOf(c.track, `${at}/clip/track`);
        unlocked(c.track, `${at}/clip/track`);
        roundTimes(c, ['start_s', 'dur_s', 'in_s']);
        d.clips.push(c);
        op.clip = c;
        touched.add(c.id);
        break;
      }
      case 'update_clip': {
        const ix = itemOf('clips', op.id, 'clip', `${at}/id`);
        const c = d.clips[ix];
        unlocked(c.track, `${at}/id`);
        if (op.set === undefined && op.merge === undefined)
          throw new TimelineError([{ field: `${at}/set`, message: 'give set or merge' }]);
        if (op.set !== undefined) setFields(c, op.set, CLIP_FIELDS, REQUIRED.clip, at);
        if (op.merge !== undefined) mergeFields(c, op.merge, CLIP_FIELDS, REQUIRED.clip, at);
        checkItem(checkClip, c, `${at}/${op.set !== undefined ? 'set' : 'merge'}`);
        trackOf(c.track, `${at}/set/track`);
        unlocked(c.track, `${at}/set/track`);
        roundTimes(c, ['start_s', 'dur_s', 'in_s']);
        touched.add(c.id);
        break;
      }
      case 'remove_clip': {
        const ix = itemOf('clips', op.id, 'clip', `${at}/id`);
        unlocked(d.clips[ix].track, `${at}/id`);
        d.clips.splice(ix, 1);
        touched.add(op.id);
        break;
      }
      case 'split_clip': {
        const ix = itemOf('clips', op.id, 'clip', `${at}/id`);
        const c = d.clips[ix];
        unlocked(c.track, `${at}/id`);
        if (!isNum(op.at_s) || op.at_s <= c.start_s + EPS || op.at_s >= clipEnd(c) - EPS) {
          throw new TimelineError([
            { field: `${at}/at_s`, message: `must be inside the clip (${c.start_s} to ${clipEnd(c)} s)` },
          ]);
        }
        const cut = roundTime(op.at_s);
        if (op.new_id === undefined) op.new_id = nextId(d, 'c');
        idFree(op.new_id, `${at}/new_id`);
        const right = { ...structuredClone(c), id: op.new_id };
        right.start_s = cut;
        right.dur_s = roundTime(clipEnd(c) - cut);
        right.in_s = roundTime((c.in_s ?? 0) + (cut - c.start_s));
        c.dur_s = roundTime(cut - c.start_s);
        // A fade-in belongs to the left piece and a fade-out to the right one; keyframes count from the clip's
        // start, so the right piece's keys move back by the cut (keys outside a piece still shape it).
        const shift = roundTime(cut - c.start_s);
        for (const k of ['look', 'mix']) {
          if (isObj(c[k])) delete c[k].fade_out_s;
          if (isObj(right[k])) delete right[k].fade_in_s;
        }
        if (isObj(right.look) && Array.isArray(right.look.keys))
          right.look.keys = right.look.keys.map((key) =>
            isObj(key) && isNum(key.at_s) ? { ...key, at_s: roundTime(key.at_s - shift) } : key,
          );
        d.clips.splice(ix + 1, 0, right);
        op.at_s = cut;
        touched.add(c.id);
        touched.add(right.id);
        break;
      }
      case 'add_marker': {
        const m = isObj(op.marker) ? op.marker : {};
        if (m.id === undefined) m.id = nextId(d, 'm');
        idFree(m.id, `${at}/marker/id`);
        checkItem(checkMarker, m, `${at}/marker`);
        roundTimes(m, ['at_s']);
        d.markers.push(m);
        op.marker = m;
        touched.add(m.id);
        break;
      }
      case 'update_marker': {
        const m = d.markers[itemOf('markers', op.id, 'marker', `${at}/id`)];
        if (op.set === undefined && op.merge === undefined)
          throw new TimelineError([{ field: `${at}/set`, message: 'give set or merge' }]);
        if (op.set !== undefined) setFields(m, op.set, MARKER_FIELDS, REQUIRED.marker, at);
        if (op.merge !== undefined) mergeFields(m, op.merge, MARKER_FIELDS, REQUIRED.marker, at);
        checkItem(checkMarker, m, `${at}/${op.set !== undefined ? 'set' : 'merge'}`);
        roundTimes(m, ['at_s']);
        touched.add(m.id);
        break;
      }
      case 'remove_marker': {
        d.markers.splice(itemOf('markers', op.id, 'marker', `${at}/id`), 1);
        touched.add(op.id);
        break;
      }
    }
    applied.push(op);
  });

  const errors = checkDoc(d, '', opts);
  if (errors.length) throw new TimelineError(errors);
  const ids = (x) => new Set([...x.tracks, ...x.clips, ...x.markers].map((i) => i.id));
  const before = ids(doc);
  const after = ids(d);
  return {
    doc: d,
    ops: applied,
    changed: [...touched].filter((id) => id === 'timeline' || (before.has(id) && after.has(id))),
    created: [...after].filter((id) => !before.has(id)),
    removed: [...before].filter((id) => !after.has(id)),
  };
}
