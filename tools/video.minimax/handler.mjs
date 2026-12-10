// video.minimax: the MiniMax provider of video.generate, on MiniMax's v2 video API (the H3 / Hailuo 3 models):
// POST /v2/video_generation, poll GET /v2/query/video_generation/<task_id>, download content.url.
// The API key is the minimax_api_key secret file; it never appears in results, errors or logs.
import { ToolError } from '../../src/lib/errors.mjs';
import { createHttp } from '../../src/lib/http.mjs';
import { dataUri, generateClip, wholeSeconds } from '../../src/lib/videogen.mjs';

const RESOLUTIONS = { '480p': '480P', '768p': '768P', '2k': '2K' };
const STATES = { queued: 'queued', running: 'running', succeeded: 'succeeded', failed: 'failed', cancelled: 'failed' };

/** @param {object} input @param {import('../../src/runner/types.mjs').Ctx} ctx */
export default async function run(input, ctx) {
  const key = await ctx.secret('minimax_api_key');
  if (!key) throw new ToolError('provider-error', 'no MiniMax key (secret file minimax_api_key)');
  const http = createHttp({
    name: 'MiniMax',
    baseUrl: ctx.config.minimaxUrl,
    headers: () => ({ authorization: `Bearer ${key}` }),
    backoffMs: Number(process.env.MX_VIDEO_BACKOFF_MS) || 1500,
  });

  const model = input.model;
  const warnings = [];
  const resolution = RESOLUTIONS[input.resolution];
  if (!resolution)
    throw new ToolError('invalid-input', `resolution: MiniMax takes 480p, 768p or 2k (got ${input.resolution})`);
  const min = /-Max/.test(model) ? 5 : 4;
  const seconds = wholeSeconds(input.seconds, { min, max: 15, fallback: 6 }, warnings, model);
  // Text-to-video needs a concrete shape; with an image, MiniMax follows the image ("adaptive").
  const ratio = input.image ? 'adaptive' : (input.aspect ?? '16:9');
  if (input.image && input.aspect)
    warnings.push('aspect: MiniMax follows the shape of the first frame; aspect was not sent');

  return generateClip(input, ctx, {
    provider: 'minimax',
    model,
    seconds,
    priced: { resolution: input.resolution },
    supports: { end_image: true, audio: true },
    warnings,
    async create({ prompt }) {
      const content = [{ type: 'text', text: prompt }];
      if (input.image)
        content.push({ type: 'image_url', role: 'first_frame', image_url: { url: await dataUri(input.image) } });
      if (input.end_image)
        content.push({ type: 'image_url', role: 'last_frame', image_url: { url: await dataUri(input.end_image) } });
      const body = { model, content, resolution, duration: seconds, ratio };
      if (input.audio !== undefined) body.generate_audio = input.audio;
      const r = await http.json('POST', '/v2/video_generation', { json: body, signal: ctx.signal });
      const id = r.task_id ?? r.task?.task_id ?? r.id;
      if (!id) throw new ToolError('provider-error', `MiniMax gave no task id: ${JSON.stringify(r).slice(0, 300)}`);
      return { task_id: String(id) };
    },
    async poll(id, price) {
      const r = await http.json('GET', `/v2/query/video_generation/${encodeURIComponent(id)}`, { signal: ctx.signal });
      const t = r.task ?? r;
      const state = STATES[t.status] ?? 'running';
      if (state === 'failed') return { state, detail: t.error?.message ?? t.error?.code ?? t.status };
      if (state !== 'succeeded') return { state };
      const url = t.content?.url ?? t.content?.video_url;
      if (!url) return { state: 'failed', detail: 'the task succeeded but gave no video url' };
      // MiniMax reports seconds, not money: the cost is the measured output seconds at the listed rate.
      const out = Number(t.usage?.output_seconds);
      const rate = price.rule?.usd_per_unit;
      return {
        state,
        url,
        ...(Number.isFinite(out) && typeof rate === 'number'
          ? { cost_usd: Math.round(out * rate * 1e6) / 1e6, cost_estimated: true, units: out }
          : {}),
      };
    },
    async download(done, file) {
      await http.download(done.url, file, { signal: ctx.signal });
    },
  });
}
