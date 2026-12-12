// How much a picture changes over time: pure functions on a stack of small grey frames.
// "Change" is the mean absolute difference of two frames' pixels, on the 0-255 scale: 0 = identical frames,
// about 1 = slow drift, tens = a hard cut or a flash.

/**
 * Frame-to-frame change. @param {Uint8Array} gray frames one after another @param {number} pixels per frame
 * @param {number} [lag] compare each frame with the one `lag` frames before it
 * @returns {Float32Array} length frames - lag; value i is the change from frame i to frame i + lag
 */
export function frameChange(gray, pixels, lag = 1) {
  const n = Math.floor(gray.length / pixels);
  const out = new Float32Array(Math.max(0, n - lag));
  for (let i = 0; i + lag < n; i++) {
    const a = i * pixels;
    const b = (i + lag) * pixels;
    let s = 0;
    for (let p = 0; p < pixels; p++) s += Math.abs(gray[a + p] - gray[b + p]);
    out[i] = s / pixels;
  }
  return out;
}

/** Mean and standard deviation of one frame's pixels: its brightness and its contrast. */
export function frameStats(gray, pixels, index) {
  let sum = 0;
  let sq = 0;
  for (let p = index * pixels; p < (index + 1) * pixels; p++) {
    sum += gray[p];
    sq += gray[p] * gray[p];
  }
  const mean = sum / pixels;
  return { mean, contrast: Math.sqrt(Math.max(0, sq / pixels - mean * mean)) };
}

/** Runs of true in a list of flags, as [first index, index after the last]. */
export function runsOf(flags) {
  const out = [];
  let start = -1;
  for (let i = 0; i <= flags.length; i++) {
    const on = i < flags.length && flags[i];
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      out.push([start, i]);
      start = -1;
    }
  }
  return out;
}

/** Median of the values in [a, b) of an array; 0 for an empty range. */
export function medianOf(values, a = 0, b = values.length) {
  const part = Array.from(values.subarray ? values.subarray(a, b) : values.slice(a, b)).sort((x, y) => x - y);
  if (!part.length) return 0;
  const mid = part.length >> 1;
  return part.length % 2 ? part[mid] : (part[mid - 1] + part[mid]) / 2;
}

/** Mean and largest value in [a, b). */
export function meanPeak(values, a, b) {
  let sum = 0;
  let peak = 0;
  for (let i = a; i < b; i++) {
    sum += values[i];
    if (values[i] > peak) peak = values[i];
  }
  return { mean: b > a ? sum / (b - a) : 0, peak };
}

/**
 * The change right on a moment against the change around it.
 * @param {Float32Array} change frame-to-frame change (lag 1) @param {number} fps @param {number} t seconds from the
 *   first analysed frame @param {{near_s: number, around_s: number}} opts near_s: how far from the moment still counts
 *   as on it; around_s: the stretch each side that is the moment's surroundings
 * @returns {{on: number, around: number}} on: the largest change within near_s; around: the median change within around_s
 */
export function changeAt(change, fps, t, { near_s, around_s }) {
  // change[i] happens between frame i and frame i + 1, i.e. at (i + 1) / fps
  const idx = (s) => Math.round(s * fps) - 1;
  const lo = Math.max(0, idx(t - near_s));
  const hi = Math.min(change.length, idx(t + near_s) + 1);
  let on = 0;
  for (let i = lo; i < hi; i++) if (change[i] > on) on = change[i];
  const a = Math.max(0, idx(t - around_s));
  const b = Math.min(change.length, idx(t + around_s) + 1);
  return { on, around: medianOf(change, a, b) };
}
