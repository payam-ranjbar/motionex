// video.openrouter: the OpenRouter provider of video.generate: one key for many video models (MiniMax Hailuo,
// Seedance, Veo, Wan, Runway...). POST /videos, poll GET /videos/<id>, download GET /videos/<id>/content.
// OpenRouter reports what each job cost (usage.cost, USD); that amount settles the ledger exactly.
// The API key is the openrouter_api_key secret file; it never appears in results, errors or logs.
import { ToolError } from '../../src/lib/errors.mjs';
import { createHttp } from '../../src/lib/http.mjs';
import { dataUri, generateClip, wholeSeconds } from '../../src/lib/videogen.mjs';

const STATES = {
  pending: 'queued',
  in_progress: 'running',
  completed: 'succeeded',
  failed: 'failed',
  cancelled: 'failed',
  expired: 'failed',
};

/** @param {object} input @param {import('../../src/runner/types.mjs').Ctx} ctx */
export default async function run(input, ctx) {
  const key = await ctx.secret('openrouter_api_key');
  if (!key) throw new ToolError('provider-error', 'no OpenRouter key (secret file openrouter_api_key)');
  const http = createHttp({
    name: 'OpenRouter',
    baseUrl: ctx.config.openrouterUrl,
    headers: () => ({ authorization: `Bearer ${key}`, 'x-title': 'motionex' }),
    backoffMs: Number(process.env.MX_VIDEO_BACKOFF_MS) || 1500,
  });

  const model = input.model;
  const warnings = [];
  // OpenRouter checks each model's lengths itself (GET /videos/models lists them).
  const seconds = wholeSeconds(input.seconds, { min: 1, max: 60, fallback: 5 }, warnings, model);

  return generateClip(input, ctx, {
    provider: 'openrouter',
    model,
    seconds,
    priced: { resolution: input.resolution },
    supports: { end_image: true, audio: true, seed: true },
    warnings,
    async create({ prompt }) {
      const body = { model, prompt, duration: seconds };
      if (input.resolution) body.resolution = input.resolution;
      if (input.aspect) body.aspect_ratio = input.aspect;
      if (input.seed !== undefined) body.seed = input.seed;
      if (input.audio !== undefined) body.generate_audio = input.audio;
      const frames = [];
      if (input.image)
        frames.push({ type: 'image_url', image_url: { url: await dataUri(input.image) }, frame_type: 'first_frame' });
      if (input.end_image)
        frames.push({
          type: 'image_url',
          image_url: { url: await dataUri(input.end_image) },
          frame_type: 'last_frame',
        });
      if (frames.length) body.frame_images = frames;
      const r = await http.json('POST', '/videos', { json: body, signal: ctx.signal });
      if (!r.id) throw new ToolError('provider-error', `OpenRouter gave no job id: ${JSON.stringify(r).slice(0, 300)}`);
      return { task_id: String(r.id) };
    },
    async poll(id) {
      const r = await http.json('GET', `/videos/${encodeURIComponent(id)}`, { signal: ctx.signal });
      const state = STATES[r.status] ?? 'running';
      if (state === 'failed')
        return { state, detail: r.error?.message ?? (typeof r.error === 'string' ? r.error : r.status) };
      if (state !== 'succeeded') return { state };
      const cost = r.usage?.cost;
      return {
        state,
        ...(typeof cost === 'number' && Number.isFinite(cost) ? { cost_usd: cost, cost_estimated: false } : {}),
      };
    },
    async download(_done, file, _warnings, id) {
      // The content route needs the key; index 0 is the job's first video.
      await http.download(`/videos/${encodeURIComponent(id)}/content?index=0`, file, {
        signal: ctx.signal,
        auth: true,
      });
    },
  });
}
