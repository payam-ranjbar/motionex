// media.motion: how much a video's picture changes over time. The measuring is in src/lib/motion.mjs; this file
// decodes the frames, resolves the times and writes the report.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ToolError } from '../../src/lib/errors.mjs';
import { runFfmpeg } from '../../src/lib/ffmpeg.mjs';
import { imageSize } from '../../src/lib/image-io.mjs';
import { changeAt, frameChange, frameStats, meanPeak, medianOf, runsOf } from '../../src/lib/motion.mjs';
import { readTimelineFile, resolveTime } from '../../src/lib/timespec.mjs';

const MAX_BYTES = 600_000_000;
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;

/** The times of a regular step: {unit, step, from?, to?} between lo and hi (seconds of the video). */
function everyTimes(every, timeline, lo, hi, what) {
  const step = every.step ?? 1;
  const unit = every.unit;
  const g = timeline?.grid;
  if (unit !== 's' && !(g && g.bpm > 0)) {
    throw new ToolError('invalid-input', `${what}: unit "${unit}" needs \`tempo\` or a timeline with a grid`);
  }
  const beat = unit === 's' ? 1 : 60 / g.bpm;
  const length = step * (unit === 'bar' ? beat * (g.beats_per_bar ?? 4) : beat);
  if (!(length > 0)) throw new ToolError('invalid-input', `${what}: the step is not a length of time`);
  const origin =
    every.from !== undefined
      ? resolveTime(every.from, timeline, `${what}.from`)
      : unit === 's'
        ? lo
        : (g.offset_s ?? 0);
  const end = Math.min(hi, every.to !== undefined ? resolveTime(every.to, timeline, `${what}.to`) : hi);
  const first = every.from !== undefined ? 0 : Math.max(0, Math.ceil((lo - origin) / length - 1e-9));
  const out = [];
  for (let k = first; origin + k * length < end - 1e-6; k++) {
    out.push(Math.round((origin + k * length) * 1e4) / 1e4);
    if (out.length > 20000) throw new ToolError('invalid-input', `${what}: more than 20000 steps`);
  }
  return { times: out, length };
}

/**
 * @param {{video: string, from_s: number, to_s?: number, fps: number, width: number, still: object,
 *   jump_threshold: number, points?: (number|string)[], points_every?: object, near_s: number, around_s?: number,
 *   stands_out: object, spans?: object[], spans_every?: object, timeline?: string, tempo?: object}} input
 * @param {import('../../src/runner/types.mjs').Ctx} ctx
 */
export default async function run(input, ctx) {
  const { signal } = ctx;
  const warnings = [];
  const timeline = await readTimelineFile(input.timeline, input.tempo);
  if (input.to_s != null && input.to_s <= input.from_s)
    throw new ToolError('invalid-input', 'to_s must be after from_s');

  // ---- decode to small grey frames
  const src = await imageSize(input.video, signal);
  const W = input.width;
  const H = Math.max(2, Math.round((W * src.height) / src.width));
  const pixels = W * H;
  const fps = input.fps;
  const wantS = input.to_s != null ? input.to_s - input.from_s : null;
  if (wantS != null && wantS * fps * pixels > MAX_BYTES) {
    throw new ToolError(
      'invalid-input',
      'too much to analyse at once: lower `fps` or `width`, or analyse a shorter stretch',
    );
  }
  ctx.progress(0, 'decoding');
  const args = ['-hide_banner', '-v', 'error'];
  if (input.from_s > 0) args.push('-ss', String(input.from_s));
  args.push('-i', input.video);
  if (wantS != null) args.push('-t', String(wantS));
  args.push(
    '-an',
    '-vf',
    `fps=${fps},scale=${W}:${H}:flags=area,format=gray`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    '-',
  );
  const decoded = await runFfmpeg(args, { signal, stdout: 'buffer' });
  const gray = decoded.stdout;
  const frames = Math.floor((gray?.length ?? 0) / pixels);
  if (frames < 2)
    throw new ToolError('invalid-input', `the stretch holds ${frames} frame(s) at ${fps} fps; nothing to compare`);
  const lo = input.from_s;
  const hi = lo + frames / fps;

  // ---- the curve
  ctx.progress(0.6, 'measuring');
  const change = frameChange(gray, pixels, 1);
  const whole = meanPeak(change, 0, change.length);
  const lag = Math.max(1, Math.round(input.still.span_s * fps));
  const slow = lag === 1 ? change : frameChange(gray, pixels, lag);
  const stillFlags = Array.from(slow, (v) => v < input.still.threshold);
  // slow[i] compares frame i with frame i + lag: it speaks for the time from i/fps to (i + lag)/fps
  const stillRuns = runsOf(stillFlags).map(([a, b]) => ({ from: lo + a / fps, to: lo + (b - 1 + lag) / fps }));
  const stillShareOf = (a, b) => {
    const i0 = Math.max(0, Math.round((a - lo) * fps));
    const i1 = Math.min(stillFlags.length, Math.round((b - lo) * fps));
    let n = 0;
    for (let i = i0; i < i1; i++) if (stillFlags[i]) n++;
    return i1 > i0 ? n / (i1 - i0) : 0;
  };
  const still = stillRuns
    .filter((r) => r.to - r.from >= input.still.min_s - 1e-9)
    .map((r) => ({ from_s: r3(r.from), to_s: r3(r.to), dur_s: r3(r.to - r.from) }));
  const jumps = [];
  for (let i = 0; i < change.length; i++) {
    if (change[i] >= input.jump_threshold) jumps.push({ t_s: r3(lo + (i + 1) / fps), change: r2(change[i]) });
  }

  // ---- points
  const points = (input.points ?? []).map((at, i) => ({ at, t: resolveTime(at, timeline, `points[${i}]`) }));
  if (input.points_every) {
    for (const t of everyTimes(input.points_every, timeline, lo, hi, 'points_every').times) points.push({ at: t, t });
  }
  points.sort((a, b) => a.t - b.t);
  let around = input.around_s;
  if (around == null) {
    let gap = Number.POSITIVE_INFINITY;
    for (let i = 1; i < points.length; i++)
      if (points[i].t > points[i - 1].t) gap = Math.min(gap, points[i].t - points[i - 1].t);
    around = Number.isFinite(gap) ? gap / 2 : 0.5;
  }
  const outside = points.filter((p) => p.t < lo || p.t > hi);
  if (outside.length) warnings.push(`${outside.length} point(s) fall outside the analysed stretch and were left out`);
  const pointRows = points
    .filter((p) => p.t >= lo && p.t <= hi)
    .map((p) => {
      const c = changeAt(change, fps, p.t - lo, { near_s: Math.max(input.near_s, 0.5 / fps), around_s: around });
      return {
        at: p.at,
        t_s: r3(p.t),
        on: r2(c.on),
        around: r2(c.around),
        ratio: c.around > 0 ? r2(c.on / c.around) : null,
        stands_out: c.on >= input.stands_out.min && c.on >= input.stands_out.ratio * c.around,
      };
    });

  // ---- spans
  const spans = (input.spans ?? []).map((s, i) => ({
    ...(s.name !== undefined ? { name: s.name } : {}),
    from: resolveTime(s.from, timeline, `spans[${i}].from`),
    to: resolveTime(s.to, timeline, `spans[${i}].to`),
  }));
  if (input.spans_every) {
    const e = everyTimes(input.spans_every, timeline, lo, hi, 'spans_every');
    for (const t of e.times) spans.push({ from: t, to: Math.min(hi, t + e.length) });
  }
  const spanRows = spans.map((s, i) => {
    if (!(s.to > s.from)) throw new ToolError('invalid-input', `spans[${i}]: \`to\` must be after \`from\``);
    // a change belongs to the moment its new frame appears: change[i] is at (i + 1) / fps, and a span is [from, to)
    const a = Math.max(0, Math.round((s.from - lo) * fps) - 1);
    const b = Math.min(change.length, Math.round((s.to - lo) * fps) - 1);
    const m = meanPeak(change, a, Math.max(a, b));
    if (b <= a) warnings.push(`span ${s.name ?? i} (${s.from}-${s.to} s) holds no analysed frame`);
    return {
      ...(s.name !== undefined ? { name: s.name } : {}),
      from_s: r3(s.from),
      to_s: r3(s.to),
      mean: r2(m.mean),
      peak: r2(m.peak),
      still_share: r3(stillShareOf(s.from, s.to)),
    };
  });

  const first = frameStats(gray, pixels, 0);
  const last = frameStats(gray, pixels, frames - 1);
  const result = {
    from_s: r3(lo),
    to_s: r3(hi),
    fps,
    frames,
    width: W,
    height: H,
    change: { mean: r2(whole.mean), median: r2(medianOf(change)), peak: r2(whole.peak) },
    still_share: r3(stillFlags.filter(Boolean).length / stillFlags.length),
    still,
    jumps,
    first_frame: { mean: r2(first.mean), contrast: r2(first.contrast) },
    last_frame: { mean: r2(last.mean), contrast: r2(last.contrast) },
    points: pointRows,
    stands_out_share: pointRows.length ? r3(pointRows.filter((p) => p.stands_out).length / pointRows.length) : null,
    spans: spanRows,
    warnings,
  };
  const curve = {
    from_s: r3(lo),
    fps,
    note: 'change[i] is the change from frame i to frame i + 1, at from_s + (i + 1) / fps',
    change: Array.from(change, r2),
  };
  await writeFile(path.join(ctx.outDir, 'motion.json'), `${JSON.stringify(curve)}\n`, 'utf8');
  ctx.progress(1, 'done');
  return { result };
}
