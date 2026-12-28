import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, highest, lowest } from '../tools/images/fit.ts';
import { animated, detailed, kind, refit, withExif, withoutExif } from '../tools/images/metadata.ts';
import { rename, unique } from '../tools/images/names.ts';
import { centered, fitted, matrix, moved, posed, resized, stored, turned, upright } from '../tools/images/shape.ts';
import { readExif } from '../tools/lib/exif.ts';
import { gif, jpegWithExif, noise, png, pngChunk, tiff } from '../scripts/images.mjs';

const bytes = (...parts) => new Uint8Array(Buffer.concat(parts.map(part => typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));

test('all eight orientations and every extra turn match a pixel by pixel reference', () => {
  // Where the upright pixel x, y comes from in a stored picture, straight from the Exif standard.
  const source = [
    (x, y) => [x, y], (x, y, w) => [w - 1 - x, y], (x, y, w, h) => [w - 1 - x, h - 1 - y], (x, y, w, h) => [x, h - 1 - y],
    (x, y) => [y, x], (x, y, w, h) => [y, h - 1 - x], (x, y, w, h) => [w - 1 - y, h - 1 - x], (x, y, w) => [w - 1 - y, x],
  ];
  const [w, h] = [5, 3];
  for (let orientation = 1; orientation <= 8; orientation++) for (const extra of [0, 90, 180, 270]) {
    const first = upright(orientation);
    const pose = { ...first, turn: (first.turn + extra) % 360 };
    const base = posed(w, h, first.turn);
    const size = posed(w, h, pose.turn);
    const [a, b, c, d, e, f] = matrix(pose, w, h);
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
      // Undo the extra clockwise turn, then the orientation.
      const [ux, uy] = { 0: [x, y], 90: [y, base.height - 1 - x], 180: [base.width - 1 - x, base.height - 1 - y], 270: [base.width - 1 - y, x] }[extra];
      const [sx, sy] = source[orientation - 1](ux, uy, w, h);
      const [cx, cy] = [sx + .5, sy + .5];
      assert.deepEqual([a * cx + c * cy + e, b * cx + d * cy + f], [x + .5, y + .5], `${orientation} + ${extra}`);
      const part = stored({ x, y, width: 1, height: 1 }, pose, w, h);
      // Adding 0 turns -0 into 0.
      assert.deepEqual({ ...part, x: part.x + 0, y: part.y + 0 }, { x: sx, y: sy, width: 1, height: 1 });
    }
  }
  for (const odd of [0, 9, -1, undefined, NaN]) assert.deepEqual(upright(odd), { flip: false, turn: 0 });
});

test('sizes shrink by the longest side, never grow and never reach zero', () => {
  assert.deepEqual(fitted(4032, 3024, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitted(3024, 4032, 1600), { width: 1200, height: 1600 });
  assert.deepEqual(fitted(800, 600, 1600), { width: 800, height: 600 });
  assert.deepEqual(fitted(800, 600, 0), { width: 800, height: 600 });
  assert.deepEqual(fitted(20000, 3, 1080), { width: 1080, height: 1 });
});

test('a crop turns with its image and returns after four turns', () => {
  let [rect, w, h] = [{ x: 3, y: 5, width: 20, height: 10 }, 100, 60];
  assert.deepEqual(turned(rect, h), { x: 45, y: 3, width: 10, height: 20 });
  for (let i = 0; i < 4; i++) [rect, w, h] = [turned(rect, h), h, w];
  assert.deepEqual(rect, { x: 3, y: 5, width: 20, height: 10 });
});

test('crop boxes stay inside the image, in whole pixels, with their shape', () => {
  for (const [w, h] of [[4032, 3024], [3024, 4032], [5000, 3], [1, 1], [17, 900], [200, 120]]) {
    for (const ratio of [0, 1, 4 / 3, 16 / 9]) {
      const inside = rect => {
        assert.ok(Object.values(rect).every(Number.isInteger), JSON.stringify(rect));
        assert.ok(rect.x >= 0 && rect.y >= 0 && rect.width >= 1 && rect.height >= 1 && rect.x + rect.width <= w && rect.y + rect.height <= h, JSON.stringify([w, h, ratio, rect]));
        return rect;
      };
      let rect = inside(centered(ratio, w, h));
      const steps = noise(600, w + h);
      for (let i = 0; i < 200; i++) {
        const [dx, dy] = [steps[i * 3] - 128, steps[i * 3 + 1] - 128].map(n => n * Math.max(w, h) / 200);
        if (i % 3) {
          const corner = ['nw', 'ne', 'sw', 'se'][steps[i * 3 + 2] & 3];
          const next = inside(resized(rect, corner, dx, dy, ratio, w, h));
          // The opposite corner never moves.
          if (corner === 'nw') assert.deepEqual([next.x + next.width, next.y + next.height], [rect.x + rect.width, rect.y + rect.height]);
          if (corner === 'se') assert.deepEqual([next.x, next.y], [rect.x, rect.y]);
          if (ratio && Math.min(w, h) > 100) assert.ok(Math.abs(next.width - next.height * ratio) <= 1.5, JSON.stringify([ratio, next]));
          rect = next;
        } else rect = inside(moved(rect, dx, dy, w, h));
      }
    }
  }
});

test('fitting gives the best quality under the limit, or the smallest copy', async () => {
  for (const curve of [q => 1000 * 1.04 ** q, q => 5000 + q * 400, q => 1e5 / (101 - q), q => 1000 * 1.04 ** q + (q % 3) * 40]) {
    for (const limit of [2000, 9000, 20000, 60000]) {
      let tries = 0;
      const { quality, bytes } = await fit(limit, async q => { tries++; return new Uint8Array(Math.round(curve(q))); });
      assert.ok(tries <= 11, String(tries));
      if (curve(lowest) > limit) assert.equal(quality, lowest);
      else assert.ok(bytes.length <= limit && (quality === highest || bytes.length >= limit * .97 || curve(quality + 1) > limit), `${limit}: ${quality}`);
    }
  }
  // An encoder that ignores quality still ends.
  assert.equal((await fit(10, async () => new Uint8Array(50))).bytes.length, 50);
});

test('names are safe, keep dots that are not endings, and never collide', () => {
  assert.equal(rename('IMG_1.HEIC', 'jpg'), 'IMG_1.jpg');
  assert.equal(rename('trip 12.05', 'jpg'), 'trip 12.05.jpg');
  assert.equal(rename('../../etc/a\\b:c.png', 'webp'), '-..-etc-a-b-c.webp');
  assert.equal(rename('.png', 'jpg'), 'image.jpg');
  assert.equal(rename('été 🌻.jpeg', 'jpg'), 'été 🌻.jpg');
  assert.deepEqual(unique(['a.jpg', 'A.jpg', 'a-2.jpg', 'a.jpg']), ['a.jpg', 'A-3.jpg', 'a-2.jpg', 'a-4.jpg']);
  assert.deepEqual(unique(['é.jpg', 'e\u0301.jpg']), ['é.jpg', 'e\u0301-2.jpg']);
  const many = unique(Array(500).fill('__proto__.png'));
  assert.equal(new Set(many).size, 500);
  assert.equal(many[0], '__proto__.png');
});

test('knows files by their content', () => {
  const box = (...brands) => bytes([0, 0, 0, 16 + 4 * (brands.length - 1)], 'ftyp', brands[0], [0, 0, 0, 0], ...brands.slice(1));
  assert.equal(kind(box('avif', 'mif1')), 'avif');
  assert.equal(kind(box('mif1', 'avif')), 'avif');
  assert.equal(kind(box('heic', 'mif1')), 'heic');
  assert.equal(kind(box('mif1', 'heic')), 'heic');
  assert.equal(kind(box('isom', 'mp42')), undefined);
  assert.equal(kind(new Uint8Array()), undefined);
  assert.equal(kind(bytes('<svg/>')), undefined);
  assert.equal(kind(gif()), 'gif');
});

test('finds animation in every format without being fooled by stills', () => {
  const webp = (...chunks) => bytes('RIFF', [0, 0, 0, 0], 'WEBP', ...chunks);
  const part = (name, size = 4) => bytes(name, [size, 0, 0, 0], new Uint8Array(size));
  const still = png(1, 1, 0, Buffer.alloc(1));
  const control = frames => pngChunk('acTL', Buffer.from([0, 0, 0, frames, 0, 0, 0, 0]));
  const heif = brand => bytes([0, 0, 0, 20], 'ftyp', brand, [0, 0, 0, 0], 'mif1');
  for (const [data, expected] of [
    [gif(2), true], [gif(1), false], [gif(3).subarray(0, 60), false], [webp(part('VP8X', 10), part('ANMF'), part('ANMF')), true], [webp(part('VP8X', 10), part('ANMF')), false],
    [webp(part('VP8 ')), false], [still, false], [png(1, 1, 0, Buffer.alloc(1), { before: [control(3)] }), true], [png(1, 1, 0, Buffer.alloc(1), { before: [control(1)] }), false],
    [heif('avis'), true], [heif('avif'), false], [heif('heic'), false], [new Uint8Array(), false],
  ]) assert.equal(animated(new Uint8Array(data)), expected);
});

test('a kept Exif block fits the new picture and drops old previews', () => {
  for (const little of [true, false]) {
    const raw = new Uint8Array(tiff({ little, orientation: 6 }));
    const before = raw.slice();
    const kept = refit(raw, 640, 480);
    assert.deepEqual(raw, before);
    const exif = readExif(kept);
    assert.deepEqual([exif.orientation, exif.make, exif.latitude, exif.longitude], [1, 'Example', 12.5, -45.25]);
    const has = (data, text) => Buffer.from(data).includes(text);
    assert.ok(!has(kept, 'PREVIEW') && has(kept, 'MAKER'));
    assert.ok(!has(refit(raw, 640, 480, true), 'MAKER'));
    // 9999 was the old size in three places.
    const old = Buffer.alloc(2);
    little ? old.writeUInt16LE(9999) : old.writeUInt16BE(9999);
    assert.ok(has(raw, old) && !has(kept, old));
    // The color space tag changes from "unknown" to sRGB.
    const tag = value => Buffer.from(little ? [1, 0xa0, 3, 0, 1, 0, 0, 0, value, value > 1 ? 255 : 0] : [0xa0, 1, 0, 3, 0, 0, 0, 1, value > 1 ? 255 : 0, value]);
    assert.ok(has(raw, tag(255)) && has(kept, tag(1)));
  }
});

test('damaged Exif blocks cannot crash or hang the tool', () => {
  const good = new Uint8Array(tiff({ orientation: 6 }));
  for (let cut = 0; cut < good.length; cut++) assert.equal(refit(good.subarray(0, cut), 10, 10, true).length, cut);
  const wild = noise(4000, 3);
  for (let i = 0; i < 2000; i++) {
    const data = good.slice();
    data[8 + wild[i * 2] % (data.length - 8)] = wild[i * 2 + 1];
    assert.equal(refit(data, 10, 10, true).length, data.length);
    readExif(jpegWithExif(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), Buffer.from(refit(data, 10, 10))));
  }
  // Every byte set: a directory that claims 65,535 entries.
  assert.equal(refit(bytes('II*\0', [8, 0, 0, 0], new Uint8Array(500).fill(255)), 1, 1, true).length, 508);
});

test('writes Exif where each format keeps it, or says it cannot', () => {
  const raw = new Uint8Array(tiff());
  const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xd9]);
  const made = withExif('jpg', jpeg, raw, 4, 4);
  assert.deepEqual(readExif(made).raw, raw);
  assert.deepEqual(bytes(...withoutExif(made)), jpeg);
  assert.equal(withExif('jpg', jpeg, bytes('II*\0', new Uint8Array(65530)), 4, 4), null);
  assert.ok(withExif('jpg', jpeg, bytes('II*\0', new Uint8Array(65523)), 4, 4));

  const picture = new Uint8Array(png(2, 2, 2, Buffer.alloc(12)));
  const marked = withExif('png', picture, raw, 2, 2);
  assert.deepEqual(readExif(marked).raw, raw);
  // The checksum matches the reference in the test's own PNG writer.
  assert.ok(Buffer.from(marked).includes(pngChunk('eXIf', Buffer.from(raw))));

  const odd = bytes(raw, [0]);
  for (const block of [raw, odd]) {
    const plain = withExif('webp', bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 ', [2, 0, 0, 0, 7, 7]), block, 300, 70000 % 16384);
    assert.equal(plain.length % 2, 0);
    assert.equal(Buffer.from(plain).readUInt32LE(4), plain.length - 8);
    assert.deepEqual([...plain.subarray(12, 30)], [...Buffer.from('VP8X'), 10, 0, 0, 0, 8, 0, 0, 0, 43, 1, 0, 111, 17, 0]);
    assert.deepEqual(readExif(plain).raw, block);
  }
  const extended = withExif('webp', bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8X', [10, 0, 0, 0, 0x10, 0, 0, 0, 1, 0, 0, 1, 0, 0], 'VP8 ', [2, 0, 0, 0, 7, 7]), raw, 2, 2);
  assert.equal(extended[20], 0x18);
  assert.equal(Buffer.from(extended).toString('latin1').split('VP8X').length, 2);
  assert.equal(withExif('avif', jpeg, raw, 4, 4), null);
});

test('leaves a JPEG alone apart from its Exif, and notices other details', () => {
  const caption = bytes([0xff, 0xe1, 0, 9], 'http://', []);
  const jpeg = bytes([0xff, 0xd8], caption, [0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);
  const twice = jpegWithExif(jpegWithExif(Buffer.from(jpeg), tiff()), tiff({ orientation: 3 }));
  assert.deepEqual(bytes(...withoutExif(new Uint8Array(twice))), jpeg);
  assert.equal(detailed(jpeg), true);
  assert.equal(detailed(bytes([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9])), false);
  assert.equal(detailed(new Uint8Array(png(1, 1, 0, Buffer.alloc(1), { before: [pngChunk('tEXt', Buffer.from('a\0b'))] }))), true);
});
