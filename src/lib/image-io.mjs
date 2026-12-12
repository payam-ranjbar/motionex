// Images in memory: {width, height, data} with data = RGBA bytes, row by row (4 per pixel, straight alpha).
// Decoding and encoding go through the shared ffmpeg wrapper, so any still format ffmpeg reads works.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { ToolError } from './errors.mjs';
import { runFfmpeg, runFfprobe } from './ffmpeg.mjs';

/** The most pixels one image may have (decoded RGBA is 4 bytes per pixel). */
export const MAX_IMAGE_PIXELS = 40_000_000;

/**
 * Image dimensions: ffprobe when present, otherwise read from ffmpeg's banner.
 * @param {string} file absolute path @param {AbortSignal} [signal]
 * @returns {Promise<{width: number, height: number}>} @throws {ToolError} invalid-input when the file is not an image
 */
export async function imageSize(file, signal) {
  try {
    const r = await runFfprobe(
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file],
      { signal },
    );
    const s = JSON.parse(r.stdout.toString()).streams?.[0];
    if (s && Number(s.width) > 0 && Number(s.height) > 0) return { width: Number(s.width), height: Number(s.height) };
  } catch {
    // ffprobe unavailable or unreadable; fall through to the ffmpeg banner.
  }
  try {
    await runFfmpeg(['-hide_banner', '-i', file], { signal });
  } catch (e) {
    const m = /, (\d{1,5})x(\d{1,5})[ ,]/.exec(e?.detail ?? '');
    if (m) return { width: Number(m[1]), height: Number(m[2]) };
  }
  throw new ToolError('invalid-input', `could not read the dimensions of "${path.basename(file)}"`);
}

/**
 * Decode the first frame of an image (or video) file to RGBA bytes.
 * @param {string} file absolute path @param {{signal?: AbortSignal}} [opts]
 * @returns {Promise<{width: number, height: number, data: Uint8Array}>}
 */
export async function decodeImage(file, { signal } = {}) {
  const { width, height } = await imageSize(file, signal);
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new ToolError('invalid-input', `${width}x${height} is more than ${MAX_IMAGE_PIXELS} pixels`);
  }
  const decoded = await runFfmpeg(
    ['-hide_banner', '-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
    { signal, stdout: 'buffer' },
  );
  const raw = decoded.stdout;
  if (!raw || raw.length !== width * height * 4) {
    throw new ToolError('tool-failed', `decoded ${raw?.length ?? 0} bytes, expected ${width * height * 4}`);
  }
  return { width, height, data: new Uint8Array(raw.buffer, raw.byteOffset, raw.length) };
}

/**
 * Write RGBA bytes as an image; the format follows the file extension (.png keeps the alpha).
 * @param {string} file absolute path @param {{width: number, height: number, data: Uint8Array}} image
 * @param {{signal?: AbortSignal}} [opts]
 */
export async function encodeImage(file, image, { signal } = {}) {
  const { width, height, data } = image;
  if (!(width > 0 && height > 0) || data.length !== width * height * 4) {
    throw new ToolError('internal', `encodeImage: ${data.length} bytes do not make a ${width}x${height} image`);
  }
  await mkdir(path.dirname(file), { recursive: true });
  const opaque = /\.jpe?g$/i.test(file);
  await runFfmpeg(
    [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${width}x${height}`,
      '-i',
      '-',
      '-frames:v',
      '1',
      ...(opaque ? ['-q:v', '3'] : ['-pix_fmt', 'rgba']),
      file,
    ],
    { signal, input: Buffer.from(data.buffer, data.byteOffset, data.length) },
  );
}

/** A new image of one colour. @param {number[]} rgba four bytes */
export function blankImage(width, height, rgba = [0, 0, 0, 0]) {
  const data = new Uint8Array(width * height * 4);
  if (rgba.some((v) => v !== 0)) for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

/** Copy the rectangle (x, y, w, h) of an image into a new one; parts outside the source stay transparent. */
export function cropImage(image, x, y, w, h) {
  const out = blankImage(w, h);
  const x0 = Math.max(0, x);
  const x1 = Math.min(image.width, x + w);
  if (x1 <= x0) return out;
  for (let row = Math.max(0, y); row < Math.min(image.height, y + h); row++) {
    const from = (row * image.width + x0) * 4;
    out.data.set(image.data.subarray(from, from + (x1 - x0) * 4), ((row - y) * w + (x0 - x)) * 4);
  }
  return out;
}

/** Draw `src` onto `dst` at (x, y) with straight-alpha "over" blending; clipped to dst. Mutates dst. */
export function drawImage(dst, src, x, y) {
  for (let sy = 0; sy < src.height; sy++) {
    const dy = y + sy;
    if (dy < 0 || dy >= dst.height) continue;
    for (let sx = 0; sx < src.width; sx++) {
      const dx = x + sx;
      if (dx < 0 || dx >= dst.width) continue;
      const s = (sy * src.width + sx) * 4;
      const a = src.data[s + 3] / 255;
      if (a === 0) continue;
      const d = (dy * dst.width + dx) * 4;
      const da = dst.data[d + 3] / 255;
      const oa = a + da * (1 - a);
      for (let c = 0; c < 3; c++) {
        dst.data[d + c] = Math.round((src.data[s + c] * a + dst.data[d + c] * da * (1 - a)) / oa);
      }
      dst.data[d + 3] = Math.round(oa * 255);
    }
  }
  return dst;
}

/** Parse "#rrggbb" (or "rrggbb") to [r, g, b]; null when it is not one. */
export function parseHexColor(text) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(text));
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** [r, g, b] as "#rrggbb". */
export const hexColor = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
