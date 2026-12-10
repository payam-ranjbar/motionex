// The engine side of a timeline: which engine fields each part of a timeline carries, their schemas, checking them,
// and compiling a timeline into the engine jobs that render it.
//
// Every engine setting a timeline holds is a field of a real tool, under the tool's own name and schema: an audio
// clip's `mix` holds audio.mix clip fields, an audio track's `mix` audio.mix track fields, and `render.picture`,
// `render.mix`, `render.mux` and `render.deliver` the fields of picture.render, audio.mix, media.mux and media.encode.
// The schemas are derived from the loaded tools at the moment they are asked for, so a field a tool gains is usable on
// a timeline at once, in the API and in the editor. The fields a timeline fills in itself (where a clip sits, the
// page that is captured, the length of the mix) are "owned": they are left out of the slot and listed with the place
// they come from, so nothing is set in two places.
//
// The two schemas that are not a tool's are the timeline's own: `look` (how a picture clip is composed into the
// frame, applied the same way by the editor's preview and by the render) and `render.frames` (how video clips become
// frames for the capture browser, which plays no H.264).
import { createAjv, formatErrors } from '../registry/ajv.mjs';
import { clipEnd, docDuration, RENDER_SECTIONS, roundTime, sourceKind } from './timeline-doc.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const HEX = '^#[0-9a-fA-F]{6}$';

export const BLEND_MODES = Object.freeze([
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
]);

/** `look`: how a picture clip is composed into the frame. The preview and the render apply it with the same code. */
export const LOOK_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  description:
    'How the clip is composed into the frame. The editor preview and the render apply it with the same code ' +
    '(lib/browser/timeline/compositor.js), so what is seen while editing is what is rendered.',
  properties: {
    fit: {
      enum: ['contain', 'cover', 'fill', 'none'],
      default: 'contain',
      description:
        'How the source fills the frame: contain (all of it, letterboxed), cover (fills the frame, edges cut), fill ' +
        '(stretched to the frame), none (its own size, centred).',
    },
    opacity: { type: 'number', minimum: 0, maximum: 1, default: 1, description: 'Opacity, 0 (invisible) to 1.' },
    blend: {
      enum: [...BLEND_MODES],
      default: 'normal',
      description:
        'How the layer mixes with the layers below it (CSS mix-blend-mode): screen for light, multiply for shade.',
    },
    x: {
      type: 'number',
      default: 0,
      description: 'Horizontal offset of the layer in pixels of the frame (+ is right).',
    },
    y: { type: 'number', default: 0, description: 'Vertical offset of the layer in pixels of the frame (+ is down).' },
    scale: { type: 'number', exclusiveMinimum: 0, default: 1, description: 'Size of the layer, 1 = fitted size.' },
    rotate: {
      type: 'number',
      default: 0,
      description: 'Rotation in degrees, clockwise, around the centre of the frame.',
    },
    fade_in_s: {
      type: 'number',
      minimum: 0,
      description: 'Fade from transparent over the first seconds of the clip. A cut keeps it on the left piece.',
    },
    fade_out_s: {
      type: 'number',
      minimum: 0,
      description: 'Fade to transparent over the last seconds of the clip. A cut keeps it on the right piece.',
    },
    filter: {
      type: 'string',
      maxLength: 500,
      description:
        'A CSS filter on the layer, e.g. "brightness(1.08) contrast(1.05) saturate(0.9)", "sepia(0.3)", "blur(6px)": ' +
        'a grade in the browser. For a grade of stills with masks and LUTs, run image.grade and use its output.',
    },
    crop: {
      type: 'object',
      additionalProperties: false,
      description: 'Pixels cut off each edge of the fitted layer (before x, y, scale and rotate).',
      properties: {
        top: { type: 'number', minimum: 0 },
        right: { type: 'number', minimum: 0 },
        bottom: { type: 'number', minimum: 0 },
        left: { type: 'number', minimum: 0 },
      },
    },
    background: {
      type: 'string',
      pattern: HEX,
      description: 'A colour filling the frame behind this layer (what `fit: contain` leaves empty).',
    },
    keys: {
      type: 'array',
      maxItems: 200,
      description:
        'Keyframes: x, y, scale, rotate and opacity at times from the start of the clip, interpolated in between ' +
        '(a push-in, a pan, a drift). A field no key gives keeps the clip value. Before the first key the first ' +
        "key's values hold, after the last the last's. Opacity multiplies with opacity and the fades.",
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['at_s'],
        properties: {
          at_s: {
            type: 'number',
            description: 'Seconds from the start of the clip (a cut moves them for the right piece).',
          },
          x: { type: 'number' },
          y: { type: 'number' },
          scale: { type: 'number', exclusiveMinimum: 0 },
          rotate: { type: 'number' },
          opacity: { type: 'number', minimum: 0, maximum: 1 },
          ease: {
            enum: ['linear', 'in', 'out', 'in-out'],
            description: 'The curve from this key to the next one. Default linear.',
          },
        },
      },
    },
  },
});

/** `render.frames`: how video clips become frames for the capture browser. */
export const FRAMES_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  description:
    'The capture browser plays no H.264, so before the picture is captured every video clip is read into frames ' +
    'by one media.ffmpeg job per clip (only the part of the clip the render uses, at the timeline fps).',
  properties: {
    format: { enum: ['jpeg', 'png'], default: 'jpeg', description: 'jpeg (small, fast) or png (lossless).' },
    quality: {
      type: 'integer',
      minimum: 1,
      maximum: 31,
      default: 2,
      description: 'JPEG quality as ffmpeg -q:v: 1 is the best, 31 the worst. Ignored for png.',
    },
    fit_frame: {
      type: 'boolean',
      default: true,
      description:
        'Scale frames down to fit inside the timeline frame (never up), so a 4K source does not slow the capture.',
    },
  },
});

const REF = { type: 'string', 'x-mx-ref': true };
const SECONDS = (description, extra = {}) => ({ type: 'number', minimum: 0, ...extra, description });

/**
 * The timeline's own fields, described for forms (the editor builds its inspector from these and from SLOTS).
 * timeline-doc.mjs is what checks them; these say what they mean.
 */
export const CORE_SCHEMAS = Object.freeze({
  timeline: {
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 200, description: 'A title for people.' },
      project: {
        type: 'string',
        maxLength: 128,
        description: 'The project id. The jobs a render runs are filed under it (job lists, spend).',
      },
      fps: {
        type: 'number',
        exclusiveMinimum: 0,
        maximum: 240,
        default: 30,
        description: 'Frames per second of the cut: timecode, frame steps and the render.',
      },
      width: { type: 'integer', minimum: 16, maximum: 8192, default: 1920, description: 'Frame width in pixels.' },
      height: { type: 'integer', minimum: 16, maximum: 8192, default: 1080, description: 'Frame height in pixels.' },
      duration_s: SECONDS('The length of the cut. Omit for the end of the last clip or marker.'),
      background: {
        type: 'string',
        pattern: HEX,
        default: '#000000',
        description: 'The colour under every layer, where no clip covers the frame.',
      },
      grid: {
        type: 'object',
        required: ['bpm'],
        description: 'The music grid: bars and beats on the ruler, and snap points for cuts and moves.',
        properties: {
          bpm: { type: 'number', exclusiveMinimum: 0, maximum: 1000, description: 'Beats per minute.' },
          beats_per_bar: { type: 'integer', minimum: 1, maximum: 64, default: 4 },
          offset_s: { type: 'number', default: 0, description: 'Where beat 1 of bar 1 falls, in seconds.' },
        },
      },
    },
  },
  track: {
    type: 'object',
    properties: {
      name: { type: 'string', maxLength: 200 },
      gain_db: {
        type: 'number',
        minimum: -120,
        maximum: 24,
        description: 'Audio tracks: the track fader in dB (the mixer track gain_db). Heard in the preview.',
      },
      muted: {
        type: 'boolean',
        description: 'Audio tracks: not heard (the mixer track mute; it can still key a sidechain).',
      },
      hidden: { type: 'boolean', description: 'Picture tracks: not drawn, in the preview or the render.' },
      locked: { type: 'boolean', description: 'Nobody, human or agent, can change the clips of a locked track.' },
    },
  },
  clip: {
    type: 'object',
    properties: {
      name: { type: 'string', maxLength: 200 },
      note: {
        type: 'string',
        maxLength: 4000,
        description: 'What this clip is for; a placeholder shows it on its slate.',
      },
      src: {
        ...REF,
        description:
          'The source: a workspace path, job:<id>/<output> or pin:<name>[#output]. .html is a page with ' +
          'window.__motion (seeked to in_s + the time into the clip), .mp4/.webm/.mov a video, .png/.jpg/.webp an ' +
          'image, .wav/.mp3/.flac sound. A video on an audio track gives its sound. No src: a placeholder.',
      },
      start_s: SECONDS('Where the clip starts on the timeline.'),
      dur_s: { type: 'number', exclusiveMinimum: 0, description: 'How long the clip plays.' },
      in_s: SECONDS('Where in the source the clip starts.', { default: 0 }),
      gain_db: {
        type: 'number',
        minimum: -120,
        maximum: 24,
        description: 'Audio clips: the clip gain in dB (the mixer clip gain_db). Heard in the preview.',
      },
      color: { type: 'string', pattern: HEX, description: 'A colour for the clip on the timeline.' },
    },
  },
  page: {
    type: 'object',
    description: 'How a page clip (.html) is loaded, in the preview and in the render alike.',
    properties: {
      globals: {
        type: 'object',
        description: 'window.NAME read from a JSON file before the page scripts run: {NAME: ref}.',
        additionalProperties: REF,
      },
      vars: {
        type: 'object',
        description:
          'window.NAME given here, any JSON value, before the page scripts run (a title, a colour, a number): ' +
          '{NAME: value}, at most 8 KB. They win over globals with the same name.',
      },
      inject: {
        type: 'array',
        maxItems: 20,
        description: 'HTML fragments spliced into the page, in order (at <!--mx:inject-->, else before </body>).',
        items: REF,
      },
      query: { type: 'string', maxLength: 2000, description: 'A query string for the page URL, without the "?".' },
    },
  },
  marker: {
    type: 'object',
    properties: {
      at_s: SECONDS('Where the marker is.'),
      label: { type: 'string', maxLength: 200 },
      color: { type: 'string', pattern: HEX },
    },
  },
});

/**
 * Every engine slot of a timeline. `tool` slots are derived from that tool's input schema (`def`: one of its $defs)
 * minus the `owned` fields, which the timeline fills in; `owned` says from where. `preview` lists the fields the
 * editor plays while editing; the rest are heard or seen in the render only.
 */
export const SLOTS = Object.freeze({
  'clip.look': {
    on: 'clips on picture tracks',
    path: 'clips[].look',
    schema: LOOK_SCHEMA,
    preview: 'all',
  },
  'clip.mix': {
    on: 'clips on audio tracks',
    path: 'clips[].mix',
    tool: 'audio.mix',
    def: 'clip',
    owned: {
      src: 'the clip src',
      at: 'the clip start_s',
      land_at: 'the clip start_s (drag the onset mark onto the moment instead)',
      offset_s: 'the clip in_s',
      duration_s: 'the clip dur_s',
      gain_db: 'the clip gain_db',
      name: 'the clip id',
    },
    preview: ['pan', 'fade_in_s', 'fade_out_s', 'onset_s'],
  },
  'track.mix': {
    on: 'audio tracks',
    path: 'tracks[].mix',
    tool: 'audio.mix',
    def: 'track',
    owned: {
      name: 'the track id in lower case (use it in bus, sidechain and track_defaults)',
      clips: 'the clips on the track',
      gain_db: 'the track gain_db',
      mute: 'the track muted',
    },
    preview: [],
  },
  'render.picture': {
    on: 'the render',
    path: 'render.picture',
    tool: 'picture.render',
    owned: {
      page: 'the timeline compositor page',
      inject: 'each page clip: page.inject',
      globals: 'the composition (MX_COMPOSITION); each page clip: page.vars',
      globals_files: 'each page clip: page.globals',
      query: 'each page clip: page.query',
      width: 'the timeline width',
      height: 'the timeline height',
      fps: 'the timeline fps',
      from_s: 'the render range',
      to_s: 'the render range',
      audio: 'the mix, joined by the mux job',
      audio_codec: 'render.mux',
      audio_bitrate_k: 'render.mux',
      name: 'picture.mp4',
    },
  },
  'render.frames': { on: 'the render', path: 'render.frames', schema: FRAMES_SCHEMA },
  'render.mix': {
    on: 'the render',
    path: 'render.mix',
    tool: 'audio.mix',
    owned: {
      tracks: 'the audio tracks and their clips',
      timeline: 'not used: timeline times are seconds',
      duration_s: 'the render range',
    },
  },
  'render.mux': {
    on: 'the render',
    path: 'render.mux',
    tool: 'media.mux',
    owned: {
      video: 'the picture job',
      audio: 'the mix job',
      audio_offset_s: '0',
      shortest: 'false: the film is as long as the picture',
      name: 'video.mp4',
    },
  },
  'render.deliver': {
    on: 'the render, when set: a delivery encode of the film',
    path: 'render.deliver',
    tool: 'media.encode',
    owned: { input: 'the muxed film', replace_audio: 'not used' },
  },
});

/** The slot of each render section. */
const RENDER_SLOT = Object.fromEntries(RENDER_SECTIONS.map((k) => [k, `render.${k}`]));

// ---------------------------------------------------------------------------------------------------------------
// Schemas

function deriveSchema(slot, toolSchema) {
  const base = slot.def ? toolSchema?.$defs?.[slot.def] : toolSchema;
  if (!isObj(base)) return null;
  const owned = new Set(Object.keys(slot.owned ?? {}));
  const properties = Object.fromEntries(Object.entries(base.properties ?? {}).filter(([k]) => !owned.has(k)));
  const out = {
    type: 'object',
    additionalProperties: false,
    ...(base.description ? { description: base.description } : {}),
    properties,
  };
  const required = (base.required ?? []).filter((k) => !owned.has(k));
  if (required.length) out.required = required;
  if (toolSchema.$defs) out.$defs = toolSchema.$defs;
  return out;
}

/**
 * The schema of every slot, from the tools loaded now.
 * @param {{get: (name: string) => ({manifest: object, available: boolean}|undefined)}} registry
 * @returns {Record<string, {on: string, path: string, tool: string|null, tool_version: string|null,
 *   available: boolean, schema: object|null, owned: Record<string, string>, preview: string[]|'all'|null}>}
 */
export function slotSchemas(registry) {
  const out = {};
  for (const [name, slot] of Object.entries(SLOTS)) {
    const entry = slot.tool ? registry?.get(slot.tool) : null;
    const schema = slot.tool ? deriveSchema(slot, entry?.manifest?.input_schema) : slot.schema;
    out[name] = {
      on: slot.on,
      path: slot.path,
      tool: slot.tool ?? null,
      tool_version: entry?.manifest?.version ?? null,
      available: slot.tool ? Boolean(entry?.available && schema) : true,
      schema,
      owned: slot.owned ?? {},
      preview: slot.preview ?? null,
      preset_names: slot.tool ? (registry?.info?.(slot.tool)?.preset_names ?? null) : null,
    };
  }
  return out;
}

/**
 * A checker of a timeline's engine settings, for applyOps/checkDoc: every slot value is validated against its schema
 * (on a copy: defaults are not written into the timeline). Compiled validators are kept per tool schema object, so a
 * reload of the tools takes effect at once.
 * @param {{get: Function}} registry
 * @returns {(doc: object, at?: string) => {field: string, message: string}[]}
 */
export function createEngineChecker(registry) {
  const ajv = createAjv();
  const compiled = new WeakMap();
  const ownCompiled = new Map();
  const validatorOf = (slotName) => {
    const slot = SLOTS[slotName];
    if (!slot.tool) {
      if (!ownCompiled.has(slotName)) ownCompiled.set(slotName, ajv.compile(structuredClone(slot.schema)));
      return { validate: ownCompiled.get(slotName) };
    }
    const entry = registry.get(slot.tool);
    const toolSchema = entry?.manifest?.input_schema;
    if (!toolSchema) return { missing: `tool ${slot.tool} is not loaded` };
    let perTool = compiled.get(toolSchema);
    if (!perTool) compiled.set(toolSchema, (perTool = new Map()));
    if (!perTool.has(slotName)) {
      const schema = deriveSchema(slot, toolSchema);
      perTool.set(slotName, schema ? ajv.compile(schema) : null);
    }
    const validate = perTool.get(slotName);
    return validate ? { validate } : { missing: `${slot.tool} has no ${slot.def ?? 'input'} schema` };
  };
  const check = (slotName, value, field, errors) => {
    const v = validatorOf(slotName);
    if (v.missing) return errors.push({ field, message: v.missing });
    const copy = structuredClone(value);
    if (!v.validate(copy))
      for (const e of formatErrors(v.validate.errors))
        errors.push({ field: `${field}${e.field === '/' ? '' : e.field}`, message: e.message });
  };

  return (doc, at = '') => {
    const errors = [];
    const kinds = new Map(doc.tracks.map((t) => [t.id, t.kind]));
    doc.tracks.forEach((t, i) => {
      if (t.mix === undefined) return;
      if (t.kind !== 'audio') errors.push({ field: `${at}/tracks/${i}/mix`, message: 'is for audio tracks' });
      else check('track.mix', t.mix, `${at}/tracks/${i}/mix`, errors);
    });
    doc.clips.forEach((c, i) => {
      const kind = kinds.get(c.track);
      if (c.look !== undefined) {
        if (kind !== 'picture')
          errors.push({ field: `${at}/clips/${i}/look`, message: 'is for clips on picture tracks' });
        else check('clip.look', c.look, `${at}/clips/${i}/look`, errors);
      }
      if (c.mix !== undefined) {
        if (kind !== 'audio') errors.push({ field: `${at}/clips/${i}/mix`, message: 'is for clips on audio tracks' });
        else check('clip.mix', c.mix, `${at}/clips/${i}/mix`, errors);
      }
    });
    for (const [k, v] of Object.entries(doc.render ?? {})) check(RENDER_SLOT[k], v, `${at}/render/${k}`, errors);
    return errors;
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Compiling a render

/** A mixer track name from a timeline track id: the id in lower case, when the mixer accepts it. */
export const mixTrackName = (id) => String(id).toLowerCase();
const MIX_TRACK_NAME = /^[a-z0-9_-]{1,32}$/;

/** Base64url of the UTF-8 JSON of a value (the `mx_vars` query parameter). */
export function encodeVars(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

/** The value of a track's automation at time t (dB): linear between points, held before the first and after the last. */
function automationAt(points, t) {
  const pts = [...points].sort((a, b) => a.at - b.at);
  if (t <= pts[0].at) return pts[0].gain_db;
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i].at) {
      const a = pts[i - 1];
      const b = pts[i];
      return b.at === a.at ? b.gain_db : a.gain_db + ((b.gain_db - a.gain_db) * (t - a.at)) / (b.at - a.at);
    }
  }
  return pts[pts.length - 1].gain_db;
}

/** Move automation points by -from (a section render starts its mix at the section's start). */
function shiftAutomation(points, from, warnings, where) {
  if (!from) return points;
  if (points.some((p) => typeof p.at !== 'number')) {
    warnings.push(`${where}: automation with timespec strings is not moved for a section render`);
    return points;
  }
  const out = points.filter((p) => p.at - from >= 0).map((p) => ({ ...p, at: roundTime(p.at - from) }));
  if (!out.length || out[0].at > 0) out.unshift({ at: 0, gain_db: automationAt(points, from) });
  return out;
}

/** Path of a stage output, written into a later stage's input and replaced by job:<id>/<output> when it runs. */
export const stageRef = (stage, output) => `stage:${stage}/${output}`;
export const STAGE_REF = /^stage:([a-z0-9:_-]+)\/(.+)$/i;

/** The output file name of a stage's input. */
function encodeName(input, fallback) {
  return typeof input?.name === 'string' && input.name ? input.name : fallback;
}

/**
 * Compile a timeline into the engine jobs that render it (pure: refs are resolved by the caller's `resolve`).
 *
 * Stages: `frames:<clip>` (media.ffmpeg, one per video clip shown), `picture` (picture.render of the compositor page,
 * with the composition as the global MX_COMPOSITION), `mix` (audio.mix of the audio tracks), `mux` (media.mux of the
 * two), `deliver` (media.encode, when render.deliver is set). Inputs refer to earlier stages as `stage:<id>/<output>`.
 *
 * @param {object} doc a valid timeline
 * @param {object} opts
 * @param {{from_s?: number, to_s?: number}} [opts.range]
 * @param {object} [opts.overrides] {picture?, frames?, mix?, mux?, deliver?}: merged over doc.render for this render
 * @param {(ref: string) => Promise<{rel: string, sha256?: string}>} opts.resolve a ref -> workspace-relative path
 * @param {string} opts.compositorPage workspace-relative path of the compositor page
 * @param {(a: unknown, b: unknown) => unknown} opts.merge JSON merge patch
 * @returns {Promise<{range: {from_s: number, to_s: number}, stages: object[], output: {stage: string, name: string}|null,
 *   warnings: string[], errors: {field: string, message: string}[]}>}
 */
export async function compileRender(doc, opts) {
  const warnings = [];
  const errors = [];
  const duration = docDuration(doc);
  const from = opts.range?.from_s ?? 0;
  const to = opts.range?.to_s ?? duration;
  if (!(from >= 0 && to > from))
    errors.push(
      duration === 0 && opts.range?.to_s === undefined
        ? { field: '/clips', message: 'nothing to render: the timeline is 0 s long' }
        : { field: '/range', message: `from_s ${from} to_s ${to} is not a range` },
    );
  const range = { from_s: roundTime(from), to_s: roundTime(to) };
  const fps = doc.fps ?? 30;
  const width = doc.width ?? 1920;
  const height = doc.height ?? 1080;
  const render = {};
  for (const k of RENDER_SECTIONS) {
    const v =
      opts.overrides?.[k] === undefined ? doc.render?.[k] : opts.merge(doc.render?.[k] ?? {}, opts.overrides[k]);
    if (v !== undefined) render[k] = v;
  }
  const inRange = (c) => c.start_s < range.to_s - 1e-9 && clipEnd(c) > range.from_s + 1e-9;
  const trackIndex = new Map(doc.tracks.map((t, i) => [t.id, i]));
  // the order of each clip on its track: on one track a clip that starts later is drawn over an earlier one
  const order = new Map();
  for (const t of doc.tracks)
    doc.clips
      .map((c, i) => [c, i])
      .filter(([c]) => c.track === t.id)
      .sort((a, b) => a[0].start_s - b[0].start_s || a[1] - b[1])
      .forEach(([c], k) => {
        order.set(c, k);
      });
  const stages = [];
  // What a clip holds, from its src; a ref that does not name a file (pin:<name>, blob:<sha>) is resolved first,
  // and the file it points at says it.
  const kindOfSrc = async (src) => {
    const k = sourceKind(src);
    if (k !== 'file' || !/^(pin|blob|job):/.test(src)) return k;
    try {
      return sourceKind((await opts.resolve(src)).rel);
    } catch {
      return k;
    }
  };
  const resolveOr = async (ref, field) => {
    try {
      return await opts.resolve(ref);
    } catch (e) {
      errors.push({ field, message: `${ref}: ${e?.detail ?? e?.message ?? e}` });
      return null;
    }
  };
  if (errors.length) return { range, stages, output: null, warnings, errors, render };

  // ---- picture: one layer per visible clip, top track first
  const layers = [];
  const frames = render.frames ?? {};
  const ext = frames.format === 'png' ? 'png' : 'jpg';
  for (const [ci, c] of doc.clips.entries()) {
    const track = doc.tracks[trackIndex.get(c.track)];
    if (track.kind !== 'picture' || !inRange(c)) continue;
    if (track.hidden) {
      warnings.push(`clip ${c.id}: track ${track.id} is hidden, so it is not rendered`);
      continue;
    }
    const field = `/clips/${ci}`;
    const layer = {
      id: c.id,
      track: track.id,
      z: doc.tracks.length - trackIndex.get(track.id),
      order: order.get(c),
      start_s: c.start_s,
      dur_s: c.dur_s,
      in_s: c.in_s ?? 0,
      ...(c.name ? { name: c.name } : {}),
      ...(c.note ? { note: c.note } : {}),
      ...(c.look ? { look: c.look } : {}),
    };
    const kind = c.src ? await kindOfSrc(c.src) : null;
    if (!c.src) {
      layer.kind = 'slate';
      warnings.push(`clip ${c.id}${c.name ? ` (${c.name})` : ''} has no source yet: it renders as a slate`);
    } else if (kind === 'page' || kind === 'image') {
      const r = await resolveOr(c.src, `${field}/src`);
      if (!r) continue;
      layer.kind = kind;
      layer.sha256 = r.sha256 ?? null;
      const params = [];
      if (kind === 'page') {
        const page = c.page ?? {};
        const globals = [];
        for (const [name, ref] of Object.entries(page.globals ?? {})) {
          const g = await resolveOr(ref, `${field}/page/globals/${name}`);
          if (g) globals.push(`${name}:${g.rel}`);
        }
        if (globals.length) params.push(`mx_globals=${encodeURIComponent(globals.join(','))}`);
        const inject = [];
        for (const [i, ref] of (page.inject ?? []).entries()) {
          const f = await resolveOr(ref, `${field}/page/inject/${i}`);
          if (f) inject.push(f.rel);
        }
        if (inject.length) params.push(`mx_inject=${encodeURIComponent(inject.join('|'))}`);
        if (page.vars && Object.keys(page.vars).length) params.push(`mx_vars=${encodeVars(page.vars)}`);
        if (page.query) params.push(page.query);
      }
      layer.url = `/w/${r.rel.split('/').map(encodeURIComponent).join('/')}${params.length ? `?${params.join('&')}` : ''}`;
    } else if (kind === 'video') {
      const r = await resolveOr(c.src, `${field}/src`);
      if (!r) continue;
      // Only the part of the clip inside the range, at the timeline fps.
      const a = Math.max(c.start_s, range.from_s);
      const b = Math.min(clipEnd(c), range.to_s);
      const t0 = roundTime((c.in_s ?? 0) + (a - c.start_s));
      const count = Math.max(1, Math.round((b - a) * fps));
      const id = `frames:${c.id}`;
      const vf = [`fps=${fps}`];
      if (frames.fit_frame !== false)
        vf.push(`scale=w=min(${width}\\,iw):h=min(${height}\\,ih):force_original_aspect_ratio=decrease`);
      const pattern = `f-%06d.${ext}`;
      stages.push({
        id,
        tool: 'media.ffmpeg',
        why: `video clip ${c.id}: the capture browser plays no H.264, so ffmpeg reads the ${count} frames it shows`,
        cache: 'reuse',
        after: [],
        input: {
          inputs: { v: c.src },
          args: [
            '-ss',
            String(t0),
            '-i',
            '{in:v}',
            '-vf',
            vf.join(','),
            '-frames:v',
            String(count),
            ...(ext === 'jpg' ? ['-q:v', String(frames.quality ?? 2)] : []),
            `{out:${pattern}}`,
          ],
          outputs: [pattern],
        },
      });
      layer.kind = 'frames';
      layer.frames = { stage: id, pattern, first: `f-000001.${ext}`, t0, fps, count };
    } else {
      warnings.push(`clip ${c.id}: ${c.src} is not a page, video or image, so it is not rendered`);
      continue;
    }
    layers.push(layer);
  }
  const hasPicture = doc.tracks.some((t) => t.kind === 'picture') && layers.length > 0;

  // ---- mix: every audio track with clips in the range
  const mixTracks = [];
  const names = new Map();
  for (const [ti, t] of doc.tracks.entries()) {
    if (t.kind !== 'audio') continue;
    const clips = [];
    for (const c of doc.clips) {
      if (c.track !== t.id || !inRange(c)) continue;
      if (!c.src) {
        warnings.push(`clip ${c.id} on audio track ${t.id} has no source yet: it is silent`);
        continue;
      }
      const kind = await kindOfSrc(c.src);
      if (kind !== 'audio' && kind !== 'video') {
        warnings.push(`clip ${c.id}: ${c.src} is not audio or video, so it is not mixed`);
        continue;
      }
      const a = Math.max(c.start_s, range.from_s);
      const b = Math.min(clipEnd(c), range.to_s);
      const clip = {
        ...(c.mix ?? {}),
        src: c.src,
        at: roundTime(a - range.from_s),
        offset_s: roundTime((c.in_s ?? 0) + (a - c.start_s)),
        duration_s: roundTime(b - a),
        name: c.id,
      };
      if (c.gain_db !== undefined) clip.gain_db = c.gain_db;
      if (a > c.start_s && clip.fade_in_s) delete clip.fade_in_s;
      if (b < clipEnd(c) && clip.fade_out_s) delete clip.fade_out_s;
      clips.push(clip);
    }
    if (!clips.length) continue;
    const name = mixTrackName(t.id);
    if (!MIX_TRACK_NAME.test(name)) {
      errors.push({
        field: `/tracks/${ti}/id`,
        message: `"${t.id}" cannot be a mixer track name (a-z, 0-9, _ and -, up to 32)`,
      });
      continue;
    }
    if (names.has(name)) {
      errors.push({
        field: `/tracks/${ti}/id`,
        message: `"${t.id}" and "${names.get(name)}" are the same mixer track name`,
      });
      continue;
    }
    names.set(name, t.id);
    const track = { ...(t.mix ?? {}), name, clips };
    if (t.gain_db !== undefined) track.gain_db = t.gain_db;
    if (t.muted) track.mute = true;
    if (Array.isArray(track.automation))
      track.automation = shiftAutomation(track.automation, range.from_s, warnings, `track ${t.id}`);
    mixTracks.push(track);
  }
  const hasMix = mixTracks.length > 0;
  if (!hasPicture && !hasMix)
    errors.push({ field: '/clips', message: 'nothing to render in this range: no picture or sound' });
  if (errors.length) return { range, stages, output: null, warnings, errors, render };

  let output = null;
  if (hasPicture) {
    const composition = {
      width,
      height,
      fps,
      duration_s: duration,
      background: doc.background ?? '#000000',
      layers,
    };
    stages.push({
      id: 'picture',
      tool: 'picture.render',
      why: `the compositor page draws the ${layers.length} picture clip(s) at each frame, the same way the editor previews them`,
      after: stages.filter((s) => s.id.startsWith('frames:')).map((s) => s.id),
      input: {
        ...(render.picture ?? {}),
        page: opts.compositorPage,
        globals: { MX_COMPOSITION: composition },
        width,
        height,
        fps,
        from_s: range.from_s,
        to_s: range.to_s,
        name: 'picture.mp4',
      },
    });
    output = { stage: 'picture', name: 'picture.mp4' };
  }
  if (hasMix) {
    const input = { ...(render.mix ?? {}), tracks: mixTracks, duration_s: roundTime(range.to_s - range.from_s) };
    stages.push({
      id: 'mix',
      tool: 'audio.mix',
      why: `${mixTracks.length} audio track(s) mixed to the length of the render`,
      after: [],
      input,
    });
    const mixName = encodeName(input.output, 'mix.wav');
    output = { stage: 'mix', name: mixName };
    if (hasPicture) {
      stages.push({
        id: 'mux',
        tool: 'media.mux',
        why: 'the picture and the mix joined; the picture is not encoded again',
        after: ['picture', 'mix'],
        input: {
          ...(render.mux ?? {}),
          video: stageRef('picture', 'picture.mp4'),
          audio: stageRef('mix', mixName),
          audio_offset_s: 0,
          shortest: false,
          name: 'video.mp4',
        },
      });
      output = { stage: 'mux', name: 'video.mp4' };
    }
  }
  if (render.deliver) {
    if (!hasPicture) warnings.push('render.deliver is ignored: the render has no picture');
    else {
      const prev = output;
      const name = encodeName(render.deliver, 'video.mp4');
      stages.push({
        id: 'deliver',
        tool: 'media.encode',
        why: 'the delivery copy (render.deliver)',
        after: [prev.stage],
        input: { ...render.deliver, input: stageRef(prev.stage, prev.name) },
      });
      output = { stage: 'deliver', name };
    }
  }
  return { range, stages, output, warnings, errors, render };
}
