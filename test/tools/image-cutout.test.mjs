// image.cutout: keying a flat background and splitting a sheet into pieces.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { blankImage, decodeImage, encodeImage } from '../../src/lib/image-io.mjs';
import { needs } from '../helpers/needs.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';
import { runTool } from '../helpers/tool-harness.mjs';

/** A sheet on `bg` with filled rectangles [x, y, w, h, [r, g, b]]. */
function sheet(width, height, bg, rects) {
  const im = blankImage(width, height, [...bg, 255]);
  for (const [x, y, w, h, c] of rects) {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) im.data.set([...c, 255], (yy * width + xx) * 4);
  }
  return im;
}
const alphaAt = (im, x, y) => im.data[(y * im.width + x) * 4 + 3];
const rgbAt = (im, x, y) => [...im.data.subarray((y * im.width + x) * 4, (y * im.width + x) * 4 + 3)];

test(
  'image.cutout: a blue screen is found from the border and keyed; the figure is untouched',
  needs('ffmpeg'),
  async () => {
    const ws = await mkTmp();
    try {
      // a red figure with a dark-blue patch inside it (near the key's hue, but enclosed and not the key)
      const im = sheet(
        120,
        100,
        [0, 0, 255],
        [
          [30, 20, 60, 60, [220, 40, 40]],
          [50, 40, 10, 10, [20, 20, 120]],
        ],
      );
      await encodeImage(path.join(ws, 'fig.png'), im);
      const { result, outputs } = await runTool('image.cutout', { image: 'fig.png', trim: false }, { workspace: ws });
      assert.equal(result.background, '#0000ff');
      assert.equal(result.method, 'chroma');
      assert.equal(result.pieces.length, 1);
      assert.ok(Math.abs(result.background_pct - 70) < 1, `background_pct ${result.background_pct}`);
      const out = await decodeImage(outputs.find((o) => o.name === 'cutout.png').abs);
      assert.equal(alphaAt(out, 5, 5), 0);
      assert.equal(alphaAt(out, 60, 30), 255);
      assert.deepEqual(rgbAt(out, 60, 30), [220, 40, 40]);
      assert.equal(alphaAt(out, 55, 45), 255, 'a near-key colour inside the figure stays');

      // trimmed with a margin
      const t = await runTool('image.cutout', { image: 'fig.png', pad_px: 4, name: 'a.png' }, { workspace: ws });
      assert.deepEqual(
        { x: t.result.pieces[0].x, y: t.result.pieces[0].y, w: t.result.pieces[0].width, h: t.result.pieces[0].height },
        { x: 26, y: 16, w: 68, h: 68 },
      );
    } finally {
      await rmTmp(ws);
    }
  },
);

test(
  'image.cutout: split in reading order with names, a detached bit joins its piece, common canvas',
  needs('ffmpeg'),
  async () => {
    const ws = await mkTmp();
    try {
      const white = [255, 255, 255];
      const im = sheet(300, 220, white, [
        [200, 20, 40, 60, [10, 120, 10]], // top right (b)
        [20, 30, 50, 50, [120, 10, 10]], // top left (a)
        [76, 40, 5, 5, [120, 10, 10]], // a spark next to a: 25 px, joins it
        [40, 140, 60, 40, [10, 10, 120]], // bottom (c)
        [150, 200, 2, 2, [0, 0, 0]], // a speck: dropped
      ]);
      await encodeImage(path.join(ws, 'sheet.png'), im);
      const { result, outputs } = await runTool(
        'image.cutout',
        { image: 'sheet.png', split: { names: ['a', 'b', 'c'] }, check_sheet: true },
        { workspace: ws },
      );
      assert.equal(result.method, 'distance');
      assert.deepEqual(
        result.pieces.map((p) => p.name),
        ['a', 'b', 'c'],
      );
      assert.equal(result.pieces[0].pixels, 2500 + 25);
      assert.ok(result.pieces[0].width >= 61, 'the spark is inside piece a');
      assert.equal(result.dropped, 1);
      assert.deepEqual(outputs.map((o) => o.name).sort(), ['a.png', 'b.png', 'c.png', 'check.png']);
      const b = await decodeImage(outputs.find((o) => o.name === 'b.png').abs);
      assert.deepEqual(rgbAt(b, 20, 30), [10, 120, 10]);

      const common = await runTool(
        'image.cutout',
        { image: 'sheet.png', split: { count: 2, order: 'x', canvas: 'common' } },
        { workspace: ws },
      );
      const [p1, p2] = common.result.pieces;
      assert.equal(p1.width, p2.width);
      assert.equal(p1.height, p2.height);
      assert.deepEqual([p1.file, p2.file], ['piece-01.png', 'piece-02.png']);

      await assert.rejects(
        runTool('image.cutout', { image: 'sheet.png', split: { names: ['a', 'b', 'c', 'd'] } }, { workspace: ws }),
        (e) => e.type === 'invalid-input' && /found 3 piece/.test(e.detail),
      );
    } finally {
      await rmTmp(ws);
    }
  },
);

test('image.cutout: background "alpha" splits a transparent sheet without keying', needs('ffmpeg'), async () => {
  const ws = await mkTmp();
  try {
    const im = blankImage(100, 60);
    for (const [x0, c] of [
      [10, [200, 0, 0]],
      [60, [0, 200, 0]],
    ]) {
      for (let y = 10; y < 50; y++) for (let x = x0; x < x0 + 30; x++) im.data.set([...c, 253], (y * 100 + x) * 4);
    }
    await encodeImage(path.join(ws, 't.png'), im);
    const { result, outputs } = await runTool(
      'image.cutout',
      { image: 't.png', background: 'alpha', snap: { above: 250 }, split: {} },
      { workspace: ws },
    );
    assert.equal(result.background, 'alpha');
    assert.equal(result.method, null);
    assert.equal(result.pieces.length, 2);
    const first = await decodeImage(outputs.find((o) => o.name === 'piece-01.png').abs);
    assert.equal(alphaAt(first, 5, 5), 255, 'alpha 253 was snapped to 255');
  } finally {
    await rmTmp(ws);
  }
});
