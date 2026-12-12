// Time specs used by timeline.layout, audio.mix and others.
// Grammar:  number (seconds) | "<scene>" | "<scene>+1.5" | "<scene>-0.2" | "<scene>#<cue>" | "<scene>#<cue>.end[+-off]"
//           | "bar:<n>[+-off]" | "beat:<n>[+-off]"   (n is 0-based and may be fractional: "bar:17.25", "beat:3.5")
//           | "marker:<id>[+-off]" | "clip:<id>[.end][+-off]"   (a timeline/1 document: its markers and clips)
// off is a number of seconds ("+1.5", "-0.2s") or of beats ("+1b", "-0.5b").
// bar:, beat: and offsets in beats need a grid {bpm, beats_per_bar, offset_s}: the timeline's `grid`, or one given
// beside it (see withTempo).
// Scene, marker and clip ids MAY contain "-": if the whole string is an id it is that item; otherwise a trailing
// [+-]<number> is split off as the offset.
import { ToolError } from './errors.mjs';

const OFFSET_RE = /([+-]\d*\.?\d+)([sb])?$/;
const SCENE_RE = /^[\w-]+$/;
const GRID_RE = /^(bar|beat):(\d+(?:\.\d+)?|\.\d+)([+-]\d*\.?\d+[sb]?)?$/;
const ITEM_RE = /^(marker|clip):(.+)$/;

/** Split a trailing offset: "+1.5", "-0.2s" (seconds) or "+1b" (beats). @returns {{rest: string, offset: number, offset_beats: number}} */
function splitOffset(text) {
  const m = OFFSET_RE.exec(text);
  if (!m) return { rest: text, offset: 0, offset_beats: 0 };
  const n = Number(m[1]);
  return { rest: text.slice(0, m.index), offset: m[2] === 'b' ? 0 : n, offset_beats: m[2] === 'b' ? n : 0 };
}

/** `offset_beats` as a field, only when there is one (a spec without it parses as before). */
const beats = (off) => (off.offset_beats ? { offset_beats: off.offset_beats } : {});

/** A timeline with a tempo given beside it: `tempo` ({bpm, beats_per_bar?, offset_s?}) fills in or overrides the
 * timeline's grid, so bar: and beat: times work with no timeline file at all.
 * @param {object|null|undefined} timeline @param {object|null|undefined} tempo @returns {object|null|undefined} */
export function withTempo(timeline, tempo) {
  if (!tempo) return timeline;
  return { ...(timeline ?? {}), grid: { ...(timeline?.grid ?? {}), ...tempo } };
}

/** @returns {{kind:'seconds', seconds:number}
 *   | {kind:'scene', scene:string, cue:number|null, end:boolean, offset:number, offset_beats:number}
 *   | {kind:'bar'|'beat', n:number, offset:number, offset_beats:number}
 *   | {kind:'marker'|'clip', id:string, end:boolean, offset:number, offset_beats:number}}
 *   (parse only; whether the scene, marker or clip exists is not checked; `offset` is seconds; `offset_beats` is
 *   present only for an offset in beats)
 * @throws {ToolError} invalid-input for an unparseable spec */
export function parseTimespec(spec) {
  if (typeof spec === 'number') {
    if (!Number.isFinite(spec)) {
      throw new ToolError('invalid-input', `time must be a finite number, got ${String(spec)}`);
    }
    return { kind: 'seconds', seconds: spec };
  }
  if (typeof spec !== 'string') {
    throw new ToolError('invalid-input', `time must be a number or a string, got ${typeof spec}`);
  }

  const grid = GRID_RE.exec(spec);
  if (grid) {
    const off = splitOffset(grid[3] ?? '');
    return { kind: grid[1], n: Number(grid[2]), offset: off.offset, ...beats(off) };
  }
  if (spec.startsWith('bar:') || spec.startsWith('beat:')) {
    const kind = spec.slice(0, spec.indexOf(':'));
    throw new ToolError('invalid-input', `invalid grid time "${spec}" (expected ${kind}:<n>[+-off], n >= 0)`);
  }

  const item = ITEM_RE.exec(spec);
  if (item) {
    const off = splitOffset(item[2]);
    const end = item[1] === 'clip' && off.rest.endsWith('.end');
    const id = end ? off.rest.slice(0, -4) : off.rest;
    if (!SCENE_RE.test(id)) throw new ToolError('invalid-input', `invalid ${item[1]} id in time "${spec}"`);
    return { kind: item[1], id, end, offset: off.offset, ...beats(off) };
  }

  // Split a trailing offset off the whole spec first (the syntactic rule), then the optional "#<cue>[.end]".
  const split = splitOffset(spec);
  const { rest, offset } = split;

  let scene = rest;
  let cue = null;
  let end = false;
  const hash = rest.indexOf('#');
  if (hash !== -1) {
    scene = rest.slice(0, hash);
    const cuePart = rest.slice(hash + 1);
    const cm = /^(\d+)(\.end)?$/.exec(cuePart);
    if (!cm) throw new ToolError('invalid-input', `invalid cue in time "${spec}" (expected #<k>[.end])`);
    cue = Number(cm[1]);
    end = cm[2] !== undefined;
  }
  if (!SCENE_RE.test(scene)) throw new ToolError('invalid-input', `invalid scene in time "${spec}"`);
  return { kind: 'scene', scene, cue, end, offset, ...beats(split) };
}

/** Resolve to seconds, rounded to 1e-4. timeline: a timeline.layout result {scenes:[{id, start, dur, cues:[{at, dur}]}], grid?}
 * or a timeline/1 document {markers:[{id, at_s}], clips:[{id, start_s, dur_s}], grid?}; grid = {bpm, beats_per_bar=4, offset_s=0}.
 * scene -> scene.start; "#k" -> cues[k].at; "#k.end" -> cues[k].at + cues[k].dur; bar:n -> offset_s + n*beats_per_bar*60/bpm;
 * beat:n -> offset_s + n*60/bpm; marker:id -> its at_s; clip:id -> its start_s (".end": start_s + dur_s).
 * A plain number needs no timeline. @throws {ToolError} invalid-input naming `what` (unknown scene, cue, marker, clip, or missing grid) */
export function resolveTime(spec, timeline, what = 'time') {
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  if (typeof spec === 'number') {
    if (!Number.isFinite(spec)) throw new ToolError('invalid-input', `${what}: time must be a finite number`);
    return r4(spec);
  }
  if (typeof spec !== 'string') {
    throw new ToolError('invalid-input', `${what}: time must be a number or a string, got ${typeof spec}`);
  }

  let t;
  try {
    t = parseTimespec(spec);
  } catch (err) {
    if (err instanceof ToolError) throw new ToolError('invalid-input', `${what}: ${err.detail}`);
    throw err;
  }
  if (t.kind === 'seconds') return r4(t.seconds);

  if (!timeline || typeof timeline !== 'object') {
    throw new ToolError('invalid-input', `${what}: time spec "${spec}" needs a timeline`);
  }

  const g = timeline.grid;
  const hasGrid = g && Number.isFinite(g.bpm) && g.bpm > 0;
  /** An offset in beats, in seconds. */
  const beatsOff = (beats) => {
    if (!beats) return 0;
    if (!hasGrid) throw new ToolError('invalid-input', `${what}: the offset in beats of "${spec}" needs a grid {bpm}`);
    return (beats * 60) / g.bpm;
  };

  if (t.kind === 'bar' || t.kind === 'beat') {
    if (!hasGrid) {
      throw new ToolError('invalid-input', `${what}: "${spec}" needs a grid {bpm, beats_per_bar, offset_s}`);
    }
    const beatsPerBar = g.beats_per_bar ?? 4;
    const gridOffset = g.offset_s ?? 0;
    const base = t.kind === 'bar' ? (t.n * beatsPerBar * 60) / g.bpm : (t.n * 60) / g.bpm;
    return r4(gridOffset + base + t.offset + beatsOff(t.offset_beats));
  }

  if (t.kind === 'marker' || t.kind === 'clip') {
    const list = (t.kind === 'marker' ? timeline.markers : timeline.clips) ?? [];
    const items = Array.isArray(list) ? list : [];
    // An id may itself end in [+-]<number>: prefer the whole text after the prefix (less ".end") when it is an id.
    const whole = spec.slice(t.kind.length + 1);
    const wholeEnd = t.kind === 'clip' && whole.endsWith('.end');
    const wholeId = wholeEnd ? whole.slice(0, -4) : whole;
    const exact = items.find((x) => x && x.id === wholeId);
    const found = exact ?? items.find((x) => x && x.id === t.id);
    if (!found) {
      const ids = items.map((x) => x?.id).join(', ') || '(none)';
      throw new ToolError('invalid-input', `${what}: unknown ${t.kind} "${t.id}" in "${spec}"; known: ${ids}`);
    }
    const end = exact ? wholeEnd : t.end;
    const off = exact ? 0 : t.offset + beatsOff(t.offset_beats);
    if (t.kind === 'marker') return r4(found.at_s + off);
    return r4(found.start_s + (end ? found.dur_s : 0) + off);
  }

  const scenes = Array.isArray(timeline.scenes) ? timeline.scenes : [];
  // A scene id may itself end in [+-]<number>, so prefer the unsplit name (whole spec, or the part before "#").
  const hash = spec.indexOf('#');
  const unsplit = hash === -1 ? spec : spec.slice(0, hash);
  const byUnsplit = scenes.find((s) => s && s.id === unsplit);
  const scene = byUnsplit ?? scenes.find((s) => s && s.id === t.scene);
  if (!scene) {
    const ids = scenes.map((s) => s?.id).join(', ') || '(none)';
    throw new ToolError('invalid-input', `${what}: unknown scene "${t.scene}" in "${spec}"; known scenes: ${ids}`);
  }
  const splitOff = t.offset + beatsOff(t.offset_beats);
  const offset = byUnsplit ? (hash === -1 ? 0 : splitOff) : splitOff;

  let base = scene.start;
  if (t.cue !== null) {
    const cues = Array.isArray(scene.cues) ? scene.cues : [];
    const cue = cues[t.cue];
    if (!cue) {
      throw new ToolError('invalid-input', `${what}: scene "${scene.id}" has ${cues.length} cue(s); no cue #${t.cue}`);
    }
    base = t.end ? cue.at + cue.dur : cue.at;
  }
  return r4(base + offset);
}

/**
 * Read a timeline JSON file (when one is given) and lay a tempo over it: what a tool with `timeline` and `tempo`
 * inputs passes to resolveTime.
 * @param {string|undefined} file absolute path, or nothing @param {object|undefined} tempo {bpm, beats_per_bar?, offset_s?}
 * @returns {Promise<object|undefined>} @throws {ToolError} input-unreadable, invalid-input
 */
export async function readTimelineFile(file, tempo) {
  if (!file) return withTempo(undefined, tempo);
  const { readFile } = await import('node:fs/promises');
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (e) {
    throw new ToolError('input-unreadable', `could not read timeline: ${e.message}`);
  }
  try {
    return withTempo(JSON.parse(text), tempo);
  } catch (e) {
    throw new ToolError('invalid-input', `timeline is not valid JSON: ${e.message}`);
  }
}
