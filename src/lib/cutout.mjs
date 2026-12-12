// Cutting figures off a flat background: find the background colour, turn it into transparency with a soft edge,
// take the background's colour out of the edge pixels, and split what is left into separate pieces.
// Pure functions on {width, height, data: RGBA bytes}; no files, no ffmpeg.
import { cropImage } from './image-io.mjs';

/**
 * The colour most of the image's border has: border pixels are counted in buckets of 16 levels per channel and the
 * fullest bucket's mean is returned. @returns {number[]} [r, g, b]
 */
export function borderColor(image) {
  const { width: W, height: H, data } = image;
  const buckets = new Map();
  const add = (x, y) => {
    const i = (y * W + x) * 4;
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    let b = buckets.get(key);
    if (!b) {
      b = [0, 0, 0, 0];
      buckets.set(key, b);
    }
    b[0] += data[i];
    b[1] += data[i + 1];
    b[2] += data[i + 2];
    b[3]++;
  };
  for (let x = 0; x < W; x++) {
    add(x, 0);
    add(x, H - 1);
  }
  for (let y = 1; y < H - 1; y++) {
    add(0, y);
    add(W - 1, y);
  }
  let best = [0, 0, 0, 0];
  for (const b of buckets.values()) if (b[3] > best[3]) best = b;
  return [best[0] / best[3], best[1] / best[3], best[2] / best[3]].map(Math.round);
}

/**
 * How the key colour is told from the picture.
 *  - 'chroma': by how far the key's strongest channel stands above the other two (green screen, blue screen). A
 *    darker or lighter patch of the same hue is still background; a green prop that is not pure green is kept.
 *  - 'distance': by plain colour distance (white, black, grey or any flat colour).
 * 'auto' picks chroma when the key colour has one channel at least 80 above both others.
 */
export function pickMethod(key, method = 'auto') {
  if (method !== 'auto') return method;
  const sorted = [...key].sort((a, b) => b - a);
  return sorted[0] - sorted[1] >= 80 ? 'chroma' : 'distance';
}

/**
 * Key an image: background pixels become transparent, pixels within `edge_px` of them get a soft alpha and lose the
 * background colour that was mixed into them, everything else stays as it is (opaque). Returns a new image.
 * @param {{width: number, height: number, data: Uint8Array}} image
 * @param {{key: number[], method?: 'auto'|'chroma'|'distance', tolerance?: number, softness?: number,
 *   edge_px?: number, connected?: boolean, despill?: boolean}} opts
 *   tolerance: how far from the key a pixel may be and still be background (default 100 chroma, 40 distance);
 *   softness: the further range over which an edge pixel fades in (default 120 chroma, 60 distance);
 *   connected: only background that reaches the image border is removed
 * @returns {{image: {width: number, height: number, data: Uint8Array}, method: string, background_px: number}}
 */
export function keyOut(image, opts) {
  const { width: W, height: H } = image;
  const N = W * H;
  const data = new Uint8Array(image.data);
  const key = opts.key;
  const method = pickMethod(key, opts.method);
  const tol = opts.tolerance ?? (method === 'chroma' ? 100 : 40);
  const soft = Math.max(1e-6, opts.softness ?? (method === 'chroma' ? 120 : 60));
  const edgePx = opts.edge_px ?? 2;

  // "closeness" 0..: 0 at the key colour, growing as the pixel leaves it.
  const k = key.indexOf(Math.max(...key));
  const [o1, o2] = [0, 1, 2].filter((c) => c !== k);
  const keyChroma = key[k] - Math.max(key[o1], key[o2]);
  const far = new Float32Array(N);
  for (let p = 0, i = 0; p < N; p++, i += 4) {
    if (method === 'chroma') far[p] = keyChroma - (data[i + k] - Math.max(data[i + o1], data[i + o2]));
    else far[p] = Math.hypot(data[i] - key[0], data[i + 1] - key[1], data[i + 2] - key[2]);
  }

  // Background: close to the key (and, when asked, reachable from the border through such pixels).
  const bg = new Uint8Array(N);
  if (opts.connected) {
    const stack = [];
    const push = (p) => {
      if (!bg[p] && far[p] <= tol) {
        bg[p] = 1;
        stack.push(p);
      }
    };
    for (let x = 0; x < W; x++) {
      push(x);
      push((H - 1) * W + x);
    }
    for (let y = 0; y < H; y++) {
      push(y * W);
      push(y * W + W - 1);
    }
    while (stack.length) {
      const p = stack.pop();
      const x = p % W;
      if (x > 0) push(p - 1);
      if (x < W - 1) push(p + 1);
      if (p >= W) push(p - W);
      if (p < N - W) push(p + W);
    }
  } else {
    for (let p = 0; p < N; p++) if (far[p] <= tol) bg[p] = 1;
  }

  // The edge band: pixels within edge_px of background (a square neighbourhood, grown one pixel at a time).
  let band = bg;
  for (let step = 0; step < edgePx; step++) {
    const next = new Uint8Array(band);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        if (band[p]) continue;
        const up = y > 0;
        const down = y < H - 1;
        const left = x > 0;
        const right = x < W - 1;
        if (
          (left && band[p - 1]) ||
          (right && band[p + 1]) ||
          (up && band[p - W]) ||
          (down && band[p + W]) ||
          (up && left && band[p - W - 1]) ||
          (up && right && band[p - W + 1]) ||
          (down && left && band[p + W - 1]) ||
          (down && right && band[p + W + 1])
        )
          next[p] = 1;
      }
    }
    band = next;
  }

  let backgroundPx = 0;
  const despill = opts.despill !== false;
  for (let p = 0, i = 0; p < N; p++, i += 4) {
    const own = data[i + 3] / 255;
    if (bg[p]) {
      data[i + 3] = 0;
      backgroundPx++;
      continue;
    }
    if (!band[p]) continue;
    const a = Math.min(1, Math.max(0, (far[p] - tol) / soft));
    if (a >= 1) continue;
    if (despill && a > 0.02) {
      // observed = a * figure + (1 - a) * key  ->  figure = (observed - (1 - a) * key) / a
      for (let c = 0; c < 3; c++) {
        data[i + c] = Math.min(255, Math.max(0, Math.round((data[i + c] - (1 - a) * key[c]) / a)));
      }
    }
    data[i + 3] = Math.round(a * own * 255);
  }
  return { image: { width: W, height: H, data }, method, background_px: backgroundPx };
}

/** Set alpha at or below `below` to 0 and at or above `above` to 255 (either may be omitted). Mutates the image. */
export function snapAlpha(image, { below, above } = {}) {
  const d = image.data;
  for (let i = 3; i < d.length; i += 4) {
    if (below != null && d[i] <= below) d[i] = 0;
    else if (above != null && d[i] >= above) d[i] = 255;
  }
  return image;
}

/**
 * The connected shapes of an image: groups of pixels whose alpha is above `alpha_min`, joined side to side.
 * @returns {{labels: Int32Array, shapes: {id: number, pixels: number, x0: number, y0: number, x1: number, y1: number,
 *   cx: number, cy: number}[]}} labels: 0 = nothing, else the shape's id; x1/y1 are exclusive
 */
export function findShapes(image, alphaMin = 127) {
  const { width: W, height: H, data } = image;
  const N = W * H;
  const labels = new Int32Array(N);
  const shapes = [];
  const stack = [];
  for (let start = 0; start < N; start++) {
    if (labels[start] || data[start * 4 + 3] <= alphaMin) continue;
    const id = shapes.length + 1;
    const s = { id, pixels: 0, x0: W, y0: H, x1: 0, y1: 0, cx: 0, cy: 0 };
    labels[start] = id;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop();
      const x = p % W;
      const y = (p - x) / W;
      s.pixels++;
      s.cx += x;
      s.cy += y;
      if (x < s.x0) s.x0 = x;
      if (y < s.y0) s.y0 = y;
      if (x + 1 > s.x1) s.x1 = x + 1;
      if (y + 1 > s.y1) s.y1 = y + 1;
      const visit = (q) => {
        if (!labels[q] && data[q * 4 + 3] > alphaMin) {
          labels[q] = id;
          stack.push(q);
        }
      };
      if (x > 0) visit(p - 1);
      if (x < W - 1) visit(p + 1);
      if (y > 0) visit(p - W);
      if (y < H - 1) visit(p + W);
    }
    s.cx /= s.pixels;
    s.cy /= s.pixels;
    shapes.push(s);
  }
  return { labels, shapes };
}

/**
 * Split a keyed image into pieces. A piece is a shape of at least `min_px` pixels; smaller shapes of at least
 * `attach_min_px` join the nearest piece (a detached hand, a spark), and anything smaller is dropped.
 * @param {{width: number, height: number, data: Uint8Array}} image
 * @param {{min_px?: number, attach_min_px?: number, count?: number, order?: 'reading'|'x'|'y'|'size',
 *   row_gap?: number, pad_px?: number, canvas?: 'trim'|'common'}} [opts]
 *   count: keep only the largest `count` pieces; row_gap: pieces whose centres differ in height by more than this
 *   fraction of the image height are on different rows (reading order);
 *   canvas 'common': every piece gets one canvas size, and pieces of a row keep their height above the row's lowest
 *   pixel (frames of one figure stay on their ground line)
 * @returns {{pieces: {image: object, x: number, y: number, width: number, height: number, pixels: number, row: number}[],
 *   dropped: number}}
 */
export function splitPieces(image, opts = {}) {
  const { width: W, height: H } = image;
  const minPx = opts.min_px ?? 400;
  const attachMin = opts.attach_min_px ?? 16;
  const pad = opts.pad_px ?? 0;
  const { labels, shapes } = findShapes(image);
  let bodies = shapes.filter((s) => s.pixels >= minPx).sort((a, b) => b.pixels - a.pixels);
  if (opts.count != null) bodies = bodies.slice(0, opts.count);
  if (!bodies.length) return { pieces: [], dropped: shapes.length };

  // order, and rows
  const byY = [...bodies].sort((a, b) => a.cy - b.cy);
  const rows = [[byY[0]]];
  const gap = (opts.row_gap ?? 0.2) * H;
  for (const s of byY.slice(1)) {
    const cur = rows[rows.length - 1];
    const mean = cur.reduce((sum, c) => sum + c.cy, 0) / cur.length;
    if (s.cy - mean > gap) rows.push([s]);
    else cur.push(s);
  }
  const rowOf = new Map();
  rows.forEach((row, r) => {
    for (const s of row) rowOf.set(s.id, r);
  });
  const order = opts.order ?? 'reading';
  let ordered;
  if (order === 'size') ordered = bodies;
  else if (order === 'x') ordered = [...bodies].sort((a, b) => a.cx - b.cx);
  else if (order === 'y') ordered = byY;
  else ordered = rows.flatMap((row) => [...row].sort((a, b) => a.cx - b.cx));

  // every kept shape belongs to one piece
  const owner = new Map(ordered.map((s, i) => [s.id, i]));
  const boxDist = (s, d) => {
    const dx = Math.max(s.x0 - d.cx, 0, d.cx - s.x1);
    const dy = Math.max(s.y0 - d.cy, 0, d.cy - s.y1);
    return dx * dx + dy * dy;
  };
  let dropped = 0;
  for (const d of shapes) {
    if (owner.has(d.id)) continue;
    if (d.pixels < attachMin || d.pixels >= minPx) {
      dropped++;
      continue;
    }
    let best = 0;
    for (let i = 1; i < ordered.length; i++) if (boxDist(ordered[i], d) < boxDist(ordered[best], d)) best = i;
    owner.set(d.id, best);
  }

  // boxes over each piece's shapes (soft edge pixels around them come along with the padding of 1)
  const boxes = ordered.map(() => ({ x0: W, y0: H, x1: 0, y1: 0, pixels: 0 }));
  for (const s of shapes) {
    const i = owner.get(s.id);
    if (i === undefined) continue;
    const b = boxes[i];
    b.x0 = Math.min(b.x0, s.x0);
    b.y0 = Math.min(b.y0, s.y0);
    b.x1 = Math.max(b.x1, s.x1);
    b.y1 = Math.max(b.y1, s.y1);
    b.pixels += s.pixels;
  }
  const grow = pad + 1;
  for (const b of boxes) {
    b.x0 = Math.max(0, b.x0 - grow);
    b.y0 = Math.max(0, b.y0 - grow);
    b.x1 = Math.min(W, b.x1 + grow);
    b.y1 = Math.min(H, b.y1 + grow);
  }

  // A soft edge pixel has no label; it goes to the piece that owns a labelled pixel beside it.
  const ownerAt = (x, y) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const l = labels[yy * W + xx];
        if (l && owner.has(l)) return owner.get(l);
      }
    }
    return undefined;
  };

  const cut = ordered.map((s, i) => {
    const b = boxes[i];
    const piece = cropImage(image, b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    for (let y = b.y0; y < b.y1; y++) {
      for (let x = b.x0; x < b.x1; x++) {
        const a = image.data[(y * W + x) * 4 + 3];
        if (a === 0) continue;
        const l = labels[y * W + x];
        const mine = l ? owner.get(l) === i : ownerAt(x, y) === i;
        if (!mine) piece.data[((y - b.y0) * piece.width + (x - b.x0)) * 4 + 3] = 0;
      }
    }
    return {
      image: piece,
      x: b.x0,
      y: b.y0,
      width: piece.width,
      height: piece.height,
      pixels: b.pixels,
      row: rowOf.get(s.id),
    };
  });

  if (opts.canvas === 'common') {
    const cw = Math.max(...cut.map((p) => p.width));
    const ground = rows.map((_, r) => Math.max(...cut.filter((p) => p.row === r).map((p) => p.y + p.height)));
    const ch = Math.max(...cut.map((p) => ground[p.row] - p.y));
    for (const p of cut) {
      const left = Math.floor((cw - p.width) / 2);
      const top = ch - (ground[p.row] - p.y);
      p.image = cropImage(p.image, -left, -top, cw, ch);
      p.x -= left;
      p.y -= top;
      p.width = cw;
      p.height = ch;
    }
  }
  return { pieces: cut, dropped };
}

/** The box of everything that is not fully transparent, or null for an empty image. */
export function contentBox(image) {
  const { width: W, height: H, data } = image;
  let x0 = W;
  let y0 = H;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (data[(y * W + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x + 1 > x1) x1 = x + 1;
      if (y + 1 > y1) y1 = y + 1;
    }
  }
  return x1 > x0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}
