// What every video.generate provider shares: the prompt the provider receives (with style, camera and exclusions),
// the paid task's life (reserve, create, poll, download, settle) and the measurement of the clip that came back.
// A provider tool (tools/video.<provider>/handler.mjs) supplies only its API: create(), poll(), download() and the
// fields its price depends on, through generateClip().
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { ToolError } from './errors.mjs';
import { runFfprobe } from './ffmpeg.mjs';
import { sleep } from './http.mjs';
import { estimate, loadPrices } from './prices.mjs';

/**
 * The shared camera moves, as plain language. No current provider API has a reliable camera field (Kling's new API
 * dropped camera_control; MiniMax H3, Seedance 2 and OpenRouter take the camera in the prompt), so every provider
 * writes these into the text.
 */
export const CAMERA_PHRASES = Object.freeze({
  static: 'the camera stays still',
  'truck-left': 'the camera trucks left',
  'truck-right': 'the camera trucks right',
  'pan-left': 'the camera pans left',
  'pan-right': 'the camera pans right',
  'push-in': 'the camera pushes in slowly',
  'pull-out': 'the camera pulls out',
  'pedestal-up': 'the camera rises',
  'pedestal-down': 'the camera lowers',
  'tilt-up': 'the camera tilts up',
  'tilt-down': 'the camera tilts down',
  'zoom-in': 'the lens zooms in',
  'zoom-out': 'the lens zooms out',
  shake: 'handheld camera shake',
  tracking: 'a tracking shot follows the subject',
});

/** "Camera: the camera pans left, then the camera rises." @param {string[]} [moves] */
export function cameraSentence(moves = []) {
  if (!moves.length) return '';
  return `Camera: ${moves.map((m) => CAMERA_PHRASES[m] ?? m).join(', then ')}.`;
}

/**
 * The text a provider receives: the prompt, the style, the camera and, for providers without a negative-prompt
 * field, what to avoid.
 * @param {{prompt?: string, style?: string, camera?: string[], negative_prompt?: string}} input
 * @param {{negativeField?: boolean}} [o] true when the provider takes negative_prompt as its own field
 */
export function composePrompt(input, { negativeField = false } = {}) {
  return [
    (input.prompt ?? '').trim(),
    input.style ? `Style: ${input.style.trim()}` : '',
    cameraSentence(input.camera),
    input.negative_prompt && !negativeField ? `Avoid: ${input.negative_prompt.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/** An image file as a data: URI (providers that take images inline). @param {string} abs @param {number} [maxBytes] */
export async function dataUri(abs, maxBytes = 30 * 1024 * 1024) {
  const type = IMAGE_TYPES[path.extname(abs).toLowerCase()];
  if (!type) throw new ToolError('invalid-input', `${path.basename(abs)}: images must be PNG, JPEG or WebP`);
  const { size } = await stat(abs);
  if (size > maxBytes)
    throw new ToolError('invalid-input', `${path.basename(abs)} is ${size} bytes; at most ${maxBytes}`);
  return `data:${type};base64,${(await readFile(abs)).toString('base64')}`;
}

/**
 * Measure a clip: length, size, frame rate, whether it has sound.
 * @param {string} file
 * @param {AbortSignal} [signal]
 */
export async function probeClip(file, signal) {
  const { stdout } = await runFfprobe(['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], {
    signal,
    stdout: 'buffer',
  });
  const info = JSON.parse(String(stdout));
  const video = (info.streams ?? []).find((s) => s.codec_type === 'video');
  if (!video) throw new ToolError('provider-error', 'the provider returned a file with no video stream');
  const [n, d] = String(video.avg_frame_rate || video.r_frame_rate || '0/1')
    .split('/')
    .map(Number);
  return {
    seconds: Math.round(Number(info.format?.duration ?? video.duration ?? 0) * 1000) / 1000,
    width: video.width,
    height: video.height,
    fps: d ? Math.round((n / d) * 1000) / 1000 : 0,
    has_audio: (info.streams ?? []).some((s) => s.codec_type === 'audio'),
  };
}

/**
 * The expected cost of one generation, from the provider's price table, checked against the request's max_usd.
 * @param {object} ctx tool context (config.pricesDirs)
 * @param {string} provider
 * @param {Record<string, unknown>} call the priced fields: model, resolution, mode, audio, ...
 * @param {number} units how many of the table's units (seconds of video) the call uses
 * @param {number} [maxUsd] the request's ceiling
 * @returns {Promise<{usd: number, estimated: true, priced: boolean, billing: string, rule: object|null}>}
 * @throws {ToolError} invalid-input when no price is known and no max_usd was given, or the price passes max_usd
 */
export async function priceCall(ctx, provider, call, units, maxUsd) {
  const table = await loadPrices(ctx.config.pricesDirs ?? [], provider);
  const billing = table?.billing ?? 'api';
  const found = estimate(table, call, units);
  if (!found) {
    if (maxUsd === undefined) {
      const what = Object.entries(call)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ');
      throw new ToolError(
        'invalid-input',
        `no price known for ${provider} (${what}); add a rule to prices/${provider}.json or pass max_usd to reserve that much`,
      );
    }
    return { usd: maxUsd, estimated: true, priced: false, billing, rule: null };
  }
  if (maxUsd !== undefined && found.usd > maxUsd) {
    throw new ToolError('invalid-input', `this call is priced at ${found.usd} USD, more than max_usd ${maxUsd}`);
  }
  return { usd: found.usd, estimated: true, priced: true, billing, rule: found.rule };
}

/**
 * Wait for a provider task. `poll` returns {state: 'queued'|'running'|'succeeded'|'failed', ...}.
 * @param {{poll: () => Promise<{state: string, progress?: number, detail?: string}>, ctx: object, what: string,
 *   intervalMs?: number, maxIntervalMs?: number}} o
 */
export async function waitForTask({ poll, ctx, what, intervalMs, maxIntervalMs = 20_000 }) {
  let wait = intervalMs ?? (Number(process.env.MX_VIDEO_POLL_MS) || 5000);
  const started = Date.now();
  for (;;) {
    const s = await poll();
    if (s.state === 'succeeded' || s.state === 'failed') return s;
    const secs = Math.round((Date.now() - started) / 1000);
    ctx.progress(typeof s.progress === 'number' ? s.progress : null, `${what}: ${s.state} (${secs} s)`);
    await sleep(wait, ctx.signal);
    wait = Math.min(maxIntervalMs, Math.round(wait * 1.5));
  }
}

/**
 * Run one paid generation from start to finish, keeping the ledger right in every outcome.
 *   resume (taskId given): no new charge; poll and download the earlier task.
 *   otherwise: reserve the price -> create the task -> poll -> commit -> download.
 *     refused at creation (a 4xx or 429): released, nothing was charged;
 *     the task failed at the provider: released, unless the provider bills failures (chargesFailures);
 *     canceled or lost while running: committed as estimated, since the provider still bills the task.
 * A poll result may carry the real cost: cost_usd (with cost_estimated when it is computed from list prices and the
 * provider's measured usage) and credits.
 * @param {object} ctx tool context
 * @param {{provider: string, model: string, price: {usd: number, estimated: boolean, billing?: string},
 *   units: number, unit: string, taskId?: string, chargesFailures?: boolean,
 *   create: () => Promise<{task_id: string}>,
 *   poll: (taskId: string) => Promise<{state: string, progress?: number, detail?: string, cost_usd?: number,
 *     cost_estimated?: boolean, credits?: number, units?: number}>,
 *   fetch: (done: object, taskId: string) => Promise<void>}} o
 * @returns {Promise<{task_id: string, done: object, cost: {usd: number, estimated: boolean, credits: number|null, charged: boolean}}>}
 */
export async function runPaidTask(ctx, o) {
  const what = `${o.provider} ${o.model}`;
  if (o.taskId) {
    ctx.log(`resuming ${what} task ${o.taskId}: no new charge`);
    const done = await waitForTask({ poll: () => o.poll(o.taskId), ctx, what });
    if (done.state === 'failed') {
      throw new ToolError('provider-error', `${what} task ${o.taskId} failed: ${done.detail ?? 'no reason given'}`);
    }
    await o.fetch(done, o.taskId);
    return { task_id: o.taskId, done, cost: { usd: 0, estimated: false, credits: null, charged: false } };
  }

  const rid = await ctx.spend.reserve({
    provider: o.provider,
    model: o.model,
    amount_usd: o.price.usd,
    estimated: o.price.estimated,
    billing: o.price.billing,
    units: o.units,
    unit: o.unit,
  });
  let taskId;
  try {
    ({ task_id: taskId } = await o.create());
  } catch (e) {
    // A refusal (4xx, 429, invalid input) created nothing. A network error or a 5xx may have: keep it counted.
    const refused =
      e instanceof ToolError &&
      (e.type === 'rate-limited' || e.type === 'invalid-input' || (e.type === 'provider-error' && !e.retryable));
    const why = String(e?.detail ?? e?.message).slice(0, 200);
    if (refused) await ctx.spend.release(rid, `refused at creation: ${why}`);
    else await ctx.spend.commit(rid, { note: `creation failed and may have started a task: ${why}` });
    throw e;
  }
  ctx.log(
    `${what} task ${taskId} created; to fetch it again without paying, submit the same input with task_id "${taskId}"`,
  );
  ctx.progress(0, `${what}: task ${taskId}`);

  let done;
  try {
    done = await waitForTask({ poll: () => o.poll(taskId), ctx, what });
  } catch (e) {
    await ctx.spend.commit(rid, {
      task_id: taskId,
      note: `stopped while the task ran (${e.type ?? 'error'}); the provider still bills it`,
    });
    throw Object.assign(e, { detail: `${e.detail ?? e.message} (task ${taskId}; resume with task_id "${taskId}")` });
  }
  if (done.state === 'failed') {
    if (o.chargesFailures) {
      await ctx.spend.commit(rid, { task_id: taskId, note: 'the task failed; this provider bills failed tasks' });
    } else await ctx.spend.release(rid, `task ${taskId} failed; not billed by ${o.provider}`);
    throw new ToolError('provider-error', `${what} task ${taskId} failed: ${done.detail ?? 'no reason given'}`);
  }
  const known = typeof done.cost_usd === 'number';
  const estimated = known ? done.cost_estimated === true : true;
  await ctx.spend.commit(rid, {
    task_id: taskId,
    ...(known ? { amount_usd: done.cost_usd, estimated } : {}),
    ...(typeof done.credits === 'number' ? { credits: done.credits } : {}),
    ...(typeof done.units === 'number' ? { units: done.units } : {}),
  });
  try {
    await o.fetch(done, taskId);
  } catch (e) {
    throw Object.assign(e, {
      detail: `${e.detail ?? e.message} (task ${taskId} is paid for; fetch it again with task_id "${taskId}")`,
    });
  }
  return {
    task_id: taskId,
    done,
    cost: { usd: known ? done.cost_usd : o.price.usd, estimated, credits: done.credits ?? null, charged: true },
  };
}

/**
 * Whole seconds a provider accepts. A fraction is rounded (with a warning); a length outside the model's range is
 * refused before anything is paid, naming the range.
 * @param {number|undefined} seconds requested
 * @param {{min: number, max: number, only?: number[], fallback: number}} range
 * @param {string[]} warnings
 * @param {string} what "MiniMax-H3"
 */
export function wholeSeconds(seconds, range, warnings, what) {
  if (seconds === undefined) return range.fallback;
  const s = Math.round(seconds);
  if (s !== seconds) warnings.push(`seconds ${seconds} was rounded to ${s}: ${what} takes whole seconds`);
  const ok = range.only ? range.only.includes(s) : s >= range.min && s <= range.max;
  if (!ok) {
    const allowed = range.only ? range.only.join(' or ') : `${range.min} to ${range.max}`;
    throw new ToolError('invalid-input', `seconds: ${what} makes clips of ${allowed} seconds (got ${seconds})`);
  }
  return s;
}

/**
 * The whole video.generate job for one provider: prompt, warnings for fields it does not take, price, the paid task,
 * the measured clip and the contract result.
 * @param {object} input validated input (refs resolved)
 * @param {object} ctx tool context
 * @param {{provider: string, model: string, seconds: number, priced: Record<string, unknown>,
 *   supports?: {negative_prompt?: boolean, seed?: boolean, end_image?: boolean, audio?: boolean},
 *   warnings?: string[], chargesFailures?: boolean,
 *   create: (o: {prompt: string, warnings: string[]}) => Promise<{task_id: string}>,
 *   poll: (taskId: string, price: {usd: number, rule?: object|null}) => Promise<object>,
 *   download: (done: object, file: string, warnings: string[], taskId: string) => Promise<void>,
 *   extra?: (done: object) => object}} a
 */
export async function generateClip(input, ctx, a) {
  const warnings = a.warnings ?? [];
  const supports = a.supports ?? {};
  if (input.negative_prompt && !supports.negative_prompt) {
    warnings.push(
      `${a.provider} has no negative-prompt field: negative_prompt was written into the prompt as "Avoid: ..."`,
    );
  }
  for (const field of ['seed', 'end_image', 'audio']) {
    if (input[field] !== undefined && !supports[field])
      warnings.push(`${field}: ${a.provider} ${a.model} does not take it; ignored`);
  }
  const prompt = composePrompt(input, { negativeField: supports.negative_prompt });
  const price = input.task_id
    ? { usd: 0, estimated: false, billing: 'api' }
    : await priceCall(ctx, a.provider, { model: a.model, ...a.priced }, a.seconds, input.max_usd);
  const file = `${input.name ?? 'clip'}.mp4`;
  const abs = path.join(ctx.outDir, file);

  const run = await runPaidTask(ctx, {
    provider: a.provider,
    model: a.model,
    price,
    units: a.seconds,
    unit: 'seconds',
    taskId: input.task_id,
    chargesFailures: a.chargesFailures,
    create: () => a.create({ prompt, warnings }),
    poll: (taskId) => a.poll(taskId, price),
    fetch: (done, taskId) => a.download(done, abs, warnings, taskId),
  });

  const clip = await probeClip(abs, ctx.signal);
  if (Math.abs(clip.seconds - a.seconds) > 0.6 && a.seconds > 0) {
    warnings.push(`asked for ${a.seconds} s, the clip is ${clip.seconds} s`);
  }
  ctx.progress(1, 'done');
  return {
    result: {
      provider: a.provider,
      model: a.model,
      task_id: run.task_id,
      file,
      ...clip,
      prompt,
      camera_applied: input.camera ? 'prompt' : 'none',
      cost: run.cost,
      warnings,
      ...(a.extra ? a.extra(run.done) : {}),
    },
  };
}
