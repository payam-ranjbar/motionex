// video.kling: the Kling provider of video.generate, on Kling's API-key API (the model is in the path):
// POST /text-to-video/<model> or /image-to-video/<model>, poll GET /tasks?task_ids=<id>, download outputs[].url.
// Kling reports what each task cost (billing[].amount); that amount, when in USD, settles the ledger exactly.
// The API key is the kling_api_key secret file; it never appears in results, errors or logs.
import { ToolError } from '../../src/lib/errors.mjs';
import { createHttp } from '../../src/lib/http.mjs';
import { dataUri, generateClip, wholeSeconds } from '../../src/lib/videogen.mjs';

/** Lengths per model family, from Kling's capability map (2026-11). Unknown models are left to the API. */
function rangeOf(model) {
  if (/^kling-4\.0-flash/.test(model)) return { min: 3, max: 20, fallback: 5 };
  if (/^kling-4\.0/.test(model)) return { min: 3, max: 30, fallback: 5 };
  if (/^kling-(v3|3\.0)/.test(model)) return { min: 3, max: 15, fallback: 5 };
  if (/^kling-v2/.test(model)) return { min: 5, max: 10, only: [5, 10], fallback: 5 };
  return { min: 1, max: 60, fallback: 5 };
}
const STATES = {
  submitted: 'queued',
  processing: 'running',
  succeeded: 'succeeded',
  succeed: 'succeeded',
  failed: 'failed',
};
const RESOLUTIONS = new Set(['720p', '1080p', '4k']);

/** The task in a /tasks answer, whatever list it comes in. */
function taskOf(r, id) {
  const d = r?.data ?? r;
  const list = Array.isArray(d) ? d : (d?.tasks ?? d?.items ?? [d]);
  return list.find((t) => t && (t.id === id || t.task_id === id)) ?? null;
}

/** @param {object} input @param {import('../../src/runner/types.mjs').Ctx} ctx */
export default async function run(input, ctx) {
  const key = await ctx.secret('kling_api_key');
  if (!key) throw new ToolError('provider-error', 'no Kling key (secret file kling_api_key)');
  const http = createHttp({
    name: 'Kling',
    baseUrl: ctx.config.klingUrl,
    headers: () => ({ authorization: `Bearer ${key}` }),
    backoffMs: Number(process.env.MX_VIDEO_BACKOFF_MS) || 1500,
  });

  const model = input.model;
  const warnings = [];
  if (!RESOLUTIONS.has(input.resolution)) {
    throw new ToolError('invalid-input', `resolution: Kling takes 720p, 1080p or 4k (got ${input.resolution})`);
  }
  if (input.end_image && !input.image)
    throw new ToolError('invalid-input', 'end_image: Kling needs a first frame (image) with it');
  const seconds = wholeSeconds(input.seconds, rangeOf(model), warnings, model);

  return generateClip(input, ctx, {
    provider: 'kling',
    model,
    seconds,
    priced: { resolution: input.resolution, audio: input.audio === true },
    supports: { end_image: true, audio: true },
    warnings,
    async create({ prompt }) {
      const settings = { duration: seconds, resolution: input.resolution };
      if (input.aspect && !input.image) settings.aspect_ratio = input.aspect;
      if (input.audio !== undefined) settings.audio = input.audio ? 'native' : 'off';
      const body = { prompt, settings, options: { external_task_id: ctx.job.id } };
      if (input.image) {
        body.contents = [{ type: 'first_frame', url: await dataUri(input.image) }];
        if (input.end_image) body.contents.push({ type: 'last_frame', url: await dataUri(input.end_image) });
      }
      const route = `/${input.image ? 'image-to-video' : 'text-to-video'}/${encodeURIComponent(model)}`;
      const r = await http.json('POST', route, { json: body, signal: ctx.signal });
      const id = r.data?.id ?? r.data?.task_id ?? r.id;
      if (!id) throw new ToolError('provider-error', `Kling gave no task id: ${JSON.stringify(r).slice(0, 300)}`);
      return { task_id: String(id) };
    },
    async poll(id) {
      const r = await http.json('GET', '/tasks', { query: { task_ids: id }, signal: ctx.signal });
      const t = taskOf(r, id);
      if (!t) return { state: 'running' };
      const state = STATES[t.status ?? t.task_status] ?? 'running';
      if (state === 'failed') return { state, detail: t.message ?? t.task_status_msg ?? 'failed' };
      if (state !== 'succeeded') return { state };
      const video = (t.outputs ?? t.task_result?.videos ?? []).find((o) => !o.type || o.type === 'video');
      if (!video?.url) return { state: 'failed', detail: 'the task succeeded but gave no video url' };
      const usd = (t.billing ?? []).filter((b) => String(b.currency).toUpperCase() === 'USD');
      const cost = usd.length ? Math.round(usd.reduce((s, b) => s + Number(b.amount || 0), 0) * 1e6) / 1e6 : undefined;
      if (!usd.length && (t.billing ?? []).length)
        warnings.push('Kling billed in another currency or in units; the ledger keeps the estimate');
      return { state, url: video.url, ...(cost !== undefined ? { cost_usd: cost, cost_estimated: false } : {}) };
    },
    async download(done, file) {
      await http.download(done.url, file, { signal: ctx.signal });
    },
  });
}
