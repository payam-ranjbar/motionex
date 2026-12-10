// video.seedance: the Seedance provider of video.generate, on BytePlus ModelArk (Volcengine Ark with MX_ARK_URL):
// POST /contents/generations/tasks, poll GET /contents/generations/tasks/<id>, download content.video_url (24 h).
// Seedance bills tokens (usage.completion_tokens); the ledger settles at the listed price per million tokens.
// The API key is the ark_api_key secret file; it never appears in results, errors or logs.
import { ToolError } from '../../src/lib/errors.mjs';
import { createHttp } from '../../src/lib/http.mjs';
import { dataUri, generateClip, wholeSeconds } from '../../src/lib/videogen.mjs';

const STATES = {
  queued: 'queued',
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  cancelled: 'failed',
  expired: 'failed',
};
const RESOLUTIONS = new Set(['480p', '720p', '1080p', '4k']);

/** Lengths per model family (BytePlus model list, 2026-11). */
function rangeOf(model) {
  if (/seedance-2-5/.test(model)) return { min: 4, max: 30, fallback: 5 };
  if (/seedance-2-0/.test(model)) return { min: 4, max: 15, fallback: 5 };
  if (/seedance-1-/.test(model)) return { min: 2, max: 12, fallback: 5 };
  return { min: 1, max: 60, fallback: 5 };
}

/** @param {object} input @param {import('../../src/runner/types.mjs').Ctx} ctx */
export default async function run(input, ctx) {
  const key = await ctx.secret('ark_api_key');
  if (!key) throw new ToolError('provider-error', 'no ModelArk key (secret file ark_api_key)');
  const http = createHttp({
    name: 'Seedance',
    baseUrl: ctx.config.arkUrl,
    headers: () => ({ authorization: `Bearer ${key}` }),
    backoffMs: Number(process.env.MX_VIDEO_BACKOFF_MS) || 1500,
  });

  const model = input.model;
  const warnings = [];
  if (!RESOLUTIONS.has(input.resolution)) {
    throw new ToolError(
      'invalid-input',
      `resolution: Seedance takes 480p, 720p, 1080p or 4k (got ${input.resolution})`,
    );
  }
  const seconds = wholeSeconds(input.seconds, rangeOf(model), warnings, model);
  if (input.seed !== undefined && /seedance-2/.test(model)) {
    warnings.push('seed: BytePlus documents seed for Seedance 1.0; a 2.x model may ignore it');
  }

  return generateClip(input, ctx, {
    provider: 'seedance',
    model,
    seconds,
    priced: { resolution: input.resolution },
    supports: { end_image: true, audio: true, seed: true },
    warnings,
    async create({ prompt }) {
      const content = [{ type: 'text', text: prompt }];
      if (input.image)
        content.push({ type: 'image_url', role: 'first_frame', image_url: { url: await dataUri(input.image) } });
      if (input.end_image)
        content.push({ type: 'image_url', role: 'last_frame', image_url: { url: await dataUri(input.end_image) } });
      const body = {
        model,
        content,
        resolution: input.resolution,
        // With a first frame Seedance wants "adaptive" (the image's shape).
        ratio: input.image ? 'adaptive' : (input.aspect ?? '16:9'),
        duration: seconds,
        watermark: false,
      };
      if (input.seed !== undefined) body.seed = Math.min(input.seed, 2 ** 31 - 1);
      if (input.audio !== undefined) body.generate_audio = input.audio;
      const r = await http.json('POST', '/contents/generations/tasks', { json: body, signal: ctx.signal });
      if (!r.id) throw new ToolError('provider-error', `Seedance gave no task id: ${JSON.stringify(r).slice(0, 300)}`);
      return { task_id: String(r.id) };
    },
    async poll(id, price) {
      const t = await http.json('GET', `/contents/generations/tasks/${encodeURIComponent(id)}`, { signal: ctx.signal });
      const state = STATES[t.status] ?? 'running';
      if (state === 'failed') return { state, detail: t.error?.message ?? t.error?.code ?? t.status };
      if (state !== 'succeeded') return { state };
      if (!t.content?.video_url) return { state: 'failed', detail: 'the task succeeded but gave no video_url' };
      const tokens = Number(t.usage?.completion_tokens);
      const perM = price.rule?.usd_per_mtoken;
      return {
        state,
        url: t.content.video_url,
        ...(Number.isFinite(tokens) && typeof perM === 'number'
          ? { cost_usd: Math.round((tokens / 1e6) * perM * 1e6) / 1e6, cost_estimated: true, credits: tokens }
          : {}),
      };
    },
    async download(done, file) {
      await http.download(done.url, file, { signal: ctx.signal });
    },
  });
}
