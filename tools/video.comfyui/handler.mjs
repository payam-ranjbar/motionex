// video.comfyui: the ComfyUI provider of video.generate. Runs a saved ComfyUI workflow (API format) on a ComfyUI
// server as an HTTP API: fill the request's fields into the workflow's node inputs, queue it, wait, download the video.
// The server's address is the comfyui_url secret file (with an optional comfyui_token for a proxy in front of it), so
// the address of a private server never appears in a workspace, a job or a log.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ToolError } from '../../src/lib/errors.mjs';
import { createHttp } from '../../src/lib/http.mjs';
import { generateClip } from '../../src/lib/videogen.mjs';

const VIDEO_EXT = /\.(mp4|webm|mov|mkv|gif|webp)$/i;

/** Set a value at "<node>.inputs.<name>" in an API-format workflow. */
function setAt(workflow, where, value) {
  const [node, ...rest] = where.split('.');
  const keyPath = rest[0] === 'inputs' ? rest.slice(1) : rest;
  if (!workflow[node] || typeof workflow[node] !== 'object') {
    throw new ToolError('invalid-input', `the workflow has no node "${node}" (from "${where}")`);
  }
  if (keyPath.length === 0)
    throw new ToolError('invalid-input', `"${where}" names no input (use <node>.inputs.<name>)`);
  workflow[node].inputs ??= {};
  let at = workflow[node].inputs;
  for (const k of keyPath.slice(0, -1)) {
    at[k] ??= {};
    at = at[k];
  }
  const last = keyPath[keyPath.length - 1];
  if (Array.isArray(at[last])) {
    throw new ToolError(
      'invalid-input',
      `"${where}" is a link from another node, not a value; bind the node that holds the value`,
    );
  }
  at[last] = value;
}

/** Width and height from aspect + resolution (the short side), rounded to a multiple of 16. */
function sizeOf(aspect = '16:9', resolution = '720p') {
  const short = /^(\d)k$/.test(resolution) ? Number(resolution[0]) * 720 : Number.parseInt(resolution, 10);
  const [aw, ah] = aspect.split(':').map(Number);
  const long = Math.round((short * Math.max(aw, ah)) / Math.min(aw, ah) / 16) * 16;
  return aw >= ah ? { width: long, height: short } : { width: short, height: long };
}

/** Every file a finished prompt saved, from /history (videos are listed under images, gifs or videos). */
function filesOf(entry) {
  const out = [];
  for (const [node, o] of Object.entries(entry?.outputs ?? {})) {
    for (const list of Object.values(o ?? {})) {
      if (!Array.isArray(list)) continue;
      for (const f of list) if (f && typeof f.filename === 'string') out.push({ node, ...f });
    }
  }
  return out;
}

/**
 * @param {object} input validated, refs resolved
 * @param {import('../../src/runner/types.mjs').Ctx} ctx
 */
export default async function run(input, ctx) {
  const baseUrl = await ctx.secret('comfyui_url');
  if (!baseUrl || !/^https?:\/\//.test(baseUrl)) {
    throw new ToolError(
      'provider-error',
      'the comfyui_url secret must hold the server address, e.g. https://comfy.example.net',
    );
  }
  const token = await ctx.secret('comfyui_token');
  const orgKey = await ctx.secret('comfyui_org_api_key');
  const http = createHttp({
    name: 'ComfyUI',
    baseUrl,
    headers: () => (token ? { authorization: `Bearer ${token}` } : {}),
    backoffMs: Number(process.env.MX_VIDEO_BACKOFF_MS) || 1500,
  });

  let workflow;
  try {
    workflow = JSON.parse(await readFile(input.workflow, 'utf8'));
  } catch (e) {
    throw new ToolError('input-unreadable', `workflow: ${e.message}`);
  }
  if (workflow?.nodes && workflow?.links) {
    throw new ToolError(
      'invalid-input',
      'the workflow is in the editor format; export it with Workflow > Export (API) and use that file',
    );
  }

  const bind = input.bind;
  const warnings = [];
  const seconds = input.seconds ?? 0;
  // Everything but the prompt and the images is set now, so a wrong binding fails before anything is paid.
  const values = {
    negative_prompt: input.negative_prompt,
    seed: input.seed,
    seconds: input.seconds,
    fps: input.fps,
    frames:
      input.seconds !== undefined && input.fps
        ? Math.round(input.seconds * input.fps) + (input.frames_plus_one ? 1 : 0)
        : undefined,
    ...(input.aspect || input.resolution ? sizeOf(input.aspect, input.resolution) : {}),
  };
  for (const [field, value] of Object.entries(values)) {
    if (value === undefined) continue;
    if (bind[field]) setAt(workflow, bind[field], value);
    else if (['seconds', 'fps', 'aspect', 'resolution'].includes(field) || (field === 'width' && input.aspect)) {
      warnings.push(
        `${field === 'width' ? 'aspect/resolution' : field} is not bound to a workflow input; the workflow's own value was used`,
      );
    }
  }
  setAt(workflow, bind.prompt, ''); // checks the binding now; the text is filled in at create
  for (const [where, value] of Object.entries(input.set ?? {})) setAt(workflow, where, value);
  if (input.image && !bind.image) warnings.push('image is not bound to a workflow input (bind.image); it was not used');

  const upload = async (abs, field) => {
    const form = new FormData();
    form.append('image', new Blob([await readFile(abs)]), `mx-${ctx.job.id}-${path.basename(abs)}`);
    form.append('type', 'input');
    form.append('overwrite', 'true');
    const up = await http.json('POST', '/upload/image', { body: form, signal: ctx.signal, retry: 'safe' });
    setAt(workflow, bind[field], up.subfolder ? `${up.subfolder}/${up.name}` : up.name);
  };

  return generateClip(input, ctx, {
    provider: 'comfyui',
    model: input.model ?? path.basename(ctx.rawInput.workflow).replace(/(\.api)?\.json$/i, ''),
    seconds,
    priced: {},
    supports: {
      negative_prompt: Boolean(bind.negative_prompt),
      seed: Boolean(bind.seed),
      end_image: Boolean(bind.end_image),
    },
    warnings,
    async create({ prompt }) {
      setAt(workflow, bind.prompt, prompt);
      if (input.image && bind.image) await upload(input.image, 'image');
      if (input.end_image && bind.end_image) await upload(input.end_image, 'end_image');
      const body = { prompt: workflow, client_id: `motionex-${ctx.job.id}` };
      if (orgKey) body.extra_data = { api_key_comfy_org: orgKey };
      const r = await http.json('POST', '/prompt', { json: body, signal: ctx.signal });
      if (r.node_errors && Object.keys(r.node_errors).length) {
        throw new ToolError(
          'invalid-input',
          `ComfyUI refused the workflow: ${JSON.stringify(r.node_errors).slice(0, 400)}`,
        );
      }
      if (!r.prompt_id)
        throw new ToolError('provider-error', `ComfyUI gave no prompt_id: ${JSON.stringify(r).slice(0, 200)}`);
      return { task_id: r.prompt_id };
    },
    async poll(id) {
      const h = await http.json('GET', `/history/${encodeURIComponent(id)}`, { signal: ctx.signal });
      const entry = h?.[id];
      if (!entry) {
        const q = await http.json('GET', '/queue', { signal: ctx.signal });
        const has = (list) => (list ?? []).some((x) => x?.[1] === id);
        if (has(q.queue_running)) return { state: 'running' };
        if (has(q.queue_pending)) return { state: 'queued' };
        return { state: 'failed', detail: 'the server has no such prompt (it may have restarted)' };
      }
      const status = entry.status ?? {};
      if (status.status_str === 'error') {
        const msg = (status.messages ?? []).find((m) => m?.[0] === 'execution_error')?.[1];
        return {
          state: 'failed',
          detail: msg ? `${msg.node_type ?? ''} ${msg.exception_message ?? ''}`.trim() : 'execution error',
        };
      }
      return status.completed ? { state: 'succeeded', entry } : { state: 'running' };
    },
    async download(done, file, w) {
      const files = filesOf(done.entry).filter((f) => !input.output_node || f.node === input.output_node);
      const video = files.find((f) => VIDEO_EXT.test(f.filename));
      if (!video) {
        const seen = files.map((f) => `${f.node}:${f.filename}`).join(', ') || 'nothing';
        throw new ToolError(
          'provider-error',
          `the workflow saved no video (it saved ${seen}); add a SaveVideo node or set output_node`,
        );
      }
      const q = new URLSearchParams({
        filename: video.filename,
        subfolder: video.subfolder ?? '',
        type: video.type ?? 'output',
      });
      const isMp4 = /\.mp4$/i.test(video.filename);
      const raw = isMp4 ? file : path.join(ctx.scratchDir, path.basename(video.filename));
      await http.download(`/view?${q}`, raw, { signal: ctx.signal, auth: true });
      if (!isMp4) {
        // webm / gif / webp become H.264 MP4, so every provider returns the same kind of file.
        await ctx.ffmpeg.run(
          [
            '-hide_banner',
            '-nostdin',
            '-v',
            'error',
            '-y',
            '-i',
            raw,
            '-c:v',
            'libx264',
            '-pix_fmt',
            'yuv420p',
            '-crf',
            '16',
            '-movflags',
            '+faststart',
            file,
          ],
          { signal: ctx.signal },
        );
        w.push(`the workflow saved ${video.filename}; it was converted to H.264 MP4`);
      }
    },
  });
}
