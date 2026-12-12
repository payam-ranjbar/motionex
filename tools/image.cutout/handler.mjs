// image.cutout: make a flat background transparent and optionally split the picture into pieces.
// The work is in src/lib/cutout.mjs (pure functions); this file reads the input, runs it and writes the PNGs.
import path from 'node:path';
import { borderColor, contentBox, findShapes, keyOut, snapAlpha, splitPieces } from '../../src/lib/cutout.mjs';
import { ToolError } from '../../src/lib/errors.mjs';
import {
  blankImage,
  cropImage,
  decodeImage,
  drawImage,
  encodeImage,
  hexColor,
  parseHexColor,
} from '../../src/lib/image-io.mjs';

const CHECK_CELL = 256;

/** `image` shrunk (never enlarged) to fit a square cell, by nearest sample. */
function fitCell(image, cell) {
  const k = Math.min(1, cell / image.width, cell / image.height);
  const w = Math.max(1, Math.round(image.width * k));
  const h = Math.max(1, Math.round(image.height * k));
  const out = blankImage(w, h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(image.height - 1, Math.floor((y + 0.5) / k));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(image.width - 1, Math.floor((x + 0.5) / k));
      const s = (sy * image.width + sx) * 4;
      out.data.set(image.data.subarray(s, s + 4), (y * w + x) * 4);
    }
  }
  return out;
}

/** Every image on a dark ground (top row) and a light ground (bottom row). */
function checkSheet(images) {
  const sheet = blankImage(CHECK_CELL * images.length, CHECK_CELL * 2, [30, 30, 34, 255]);
  for (let y = CHECK_CELL; y < CHECK_CELL * 2; y++) {
    for (let x = 0; x < sheet.width; x++) sheet.data.set([205, 205, 205, 255], (y * sheet.width + x) * 4);
  }
  images.forEach((im, i) => {
    const t = fitCell(im, CHECK_CELL - 12);
    const x = i * CHECK_CELL + Math.floor((CHECK_CELL - t.width) / 2);
    for (const row of [0, 1]) drawImage(sheet, t, x, row * CHECK_CELL + Math.floor((CHECK_CELL - t.height) / 2));
  });
  return sheet;
}

/**
 * @param {{image: string, background: string, method: string, tolerance?: number, softness?: number, edge_px: number,
 *   connected: boolean, despill: boolean, snap?: {below?: number, above?: number}, split?: object, trim: boolean,
 *   pad_px: number, name: string, check_sheet: boolean}} input refs already resolved to absolute paths
 * @param {import('../../src/runner/types.mjs').Ctx} ctx
 */
export default async function run(input, ctx) {
  const { signal } = ctx;
  const warnings = [];
  ctx.progress(0, 'decoding');
  const source = await decodeImage(input.image, { signal });
  const { width, height } = source;

  // ---- key
  let keyed = source;
  let background = 'alpha';
  let method = null;
  if (input.background !== 'alpha') {
    const key = input.background === 'auto' ? borderColor(source) : parseHexColor(input.background);
    if (!key) {
      throw new ToolError(
        'invalid-input',
        `background must be "auto", "alpha" or "#rrggbb", got "${input.background}"`,
      );
    }
    ctx.progress(0.2, 'keying');
    const r = keyOut(source, {
      key,
      method: input.method,
      tolerance: input.tolerance,
      softness: input.softness,
      edge_px: input.edge_px,
      connected: input.connected,
      despill: input.despill,
    });
    keyed = r.image;
    background = hexColor(key);
    method = r.method;
  }
  if (input.snap) snapAlpha(keyed, input.snap);

  let clear = 0;
  for (let i = 3; i < keyed.data.length; i += 4) if (keyed.data[i] === 0) clear++;
  const backgroundPct = Math.round((clear / (width * height)) * 1e4) / 100;
  if (clear === 0) warnings.push('nothing became transparent: check `background`, `tolerance` and `method`');
  if (clear === width * height)
    warnings.push('the whole image became transparent: lower `tolerance` or name the background colour');

  // ---- one image, or pieces
  const outputs = [];
  let dropped = 0;
  if (input.split) {
    ctx.progress(0.5, 'splitting');
    const s = input.split;
    const names = s.names ?? null;
    const r = splitPieces(keyed, {
      min_px: s.min_px,
      attach_min_px: s.attach_min_px,
      count: names ? names.length : s.count,
      order: s.order,
      row_gap: s.row_gap,
      pad_px: input.pad_px,
      canvas: s.canvas,
    });
    dropped = r.dropped;
    if (names && new Set(names).size !== names.length)
      throw new ToolError('invalid-input', 'split.names holds a name twice');
    if (!r.pieces.length || (names && r.pieces.length < names.length)) {
      const sizes = findShapes(keyed)
        .shapes.map((x) => x.pixels)
        .sort((a, b) => b - a)
        .slice(0, 12);
      const want = names ? `${names.length} pieces` : 'a piece';
      throw new ToolError(
        'invalid-input',
        `found ${r.pieces.length} piece(s) of at least ${s.min_px} px, expected ${want}; the largest shapes have ${sizes.join(', ') || 'no'} px`,
      );
    }
    r.pieces.forEach((p, i) => {
      const name = names ? names[i] : `piece-${String(i + 1).padStart(2, '0')}`;
      outputs.push({ name, file: `${name}.png`, image: p.image, x: p.x, y: p.y, pixels: p.pixels });
    });
  } else {
    let image = keyed;
    let x = 0;
    let y = 0;
    if (input.trim) {
      const box = contentBox(keyed);
      if (box) {
        x = box.x - input.pad_px;
        y = box.y - input.pad_px;
        image = cropImage(keyed, x, y, box.width + 2 * input.pad_px, box.height + 2 * input.pad_px);
      }
    }
    let pixels = 0;
    for (let i = 3; i < image.data.length; i += 4) if (image.data[i] > 127) pixels++;
    outputs.push({ name: input.name.replace(/\.png$/, ''), file: input.name, image, x, y, pixels });
  }

  // ---- write
  for (let i = 0; i < outputs.length; i++) {
    ctx.progress(0.6 + (0.35 * i) / outputs.length, outputs[i].file);
    await encodeImage(path.join(ctx.outDir, outputs[i].file), outputs[i].image, { signal });
  }
  if (input.check_sheet) {
    await encodeImage(path.join(ctx.outDir, 'check.png'), checkSheet(outputs.map((o) => o.image)), { signal });
  }
  ctx.progress(1, 'done');
  return {
    result: {
      width,
      height,
      background,
      method,
      background_pct: backgroundPct,
      pieces: outputs.map((o) => ({
        name: o.name,
        file: o.file,
        x: o.x,
        y: o.y,
        width: o.image.width,
        height: o.image.height,
        pixels: o.pixels,
      })),
      dropped,
      warnings,
    },
  };
}
