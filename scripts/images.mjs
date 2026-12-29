import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { readExif } from '../tools/lib/exif.ts';

const file = (name, buffer, mimeType = '') => ({ name, mimeType, buffer: Buffer.from(buffer) });
const u32 = value => { const out = Buffer.alloc(4); out.writeUInt32BE(value); return out; };

export function pngChunk(name, data) {
  const body = Buffer.concat([Buffer.from(name, 'latin1'), data]);
  return Buffer.concat([u32(data.length), body, u32(crc32(body))]);
}
// type: 0 gray, 2 RGB, 3 palette, 6 RGBA
export function png(width, height, type, rows, { depth = 8, before = [] } = {}) {
  const line = Math.ceil(width * depth * { 0: 1, 2: 3, 3: 1, 6: 4 }[type] / 8);
  const data = Buffer.alloc((line + 1) * height);
  for (let y = 0; y < height; y++) data.set(rows.subarray(y * line, (y + 1) * line), y * (line + 1) + 1);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), pngChunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.from([depth, type, 0, 0, 0])])),
    ...before, pngChunk('IDAT', deflateSync(data)), pngChunk('IEND', Buffer.alloc(0))]);
}

// An Exif block with an orientation, a camera, a place, a maker's section and a small preview.
export function tiff({ little = true, orientation = 1, place = true, preview = Buffer.from('PREVIEW-BYTES'), maker = Buffer.from('MAKER-SECRET') } = {}) {
  const number = (value, size) => { const out = Buffer.alloc(size); little ? out.writeUIntLE(value, 0, size) : out.writeUIntBE(value, 0, size); return out; };
  const short = value => Buffer.concat([number(value, 2), Buffer.alloc(2)]);
  const entry = (tag, type, count, value) => Buffer.concat([number(tag, 2), number(type, 2), number(count, 4), value]);
  const lists = [], extra = [];
  const sizes = [5 + place, 4, 4, 2].map(n => 2 + n * 12 + 4);
  const starts = sizes.map((_, i) => 8 + sizes.slice(0, i).reduce((a, b) => a + b, 0));
  let end = starts[3] + sizes[3];
  const put = data => { extra.push(data); end += data.length; return number(end - data.length, 4); };
  const angle = (...parts) => Buffer.concat(parts.flatMap(part => [number(part, 4), number(1, 4)]));
  lists.push([entry(0x100, 4, 1, number(9999, 4)), entry(0x10f, 2, 8, put(Buffer.from('Example\0'))), entry(0x110, 2, 4, Buffer.from('C-1\0')), entry(0x112, 3, 1, short(orientation)),
    entry(0x8769, 4, 1, number(starts[1], 4)), ...place ? [entry(0x8825, 4, 1, number(starts[2], 4))] : []]);
  lists.push([entry(0x927c, 7, maker.length, put(maker)), entry(0xa001, 3, 1, short(65535)), entry(0xa002, 3, 1, short(9999)), entry(0xa003, 4, 1, number(9999, 4))]);
  lists.push([entry(1, 2, 2, Buffer.from('N\0\0\0')), entry(2, 5, 3, put(angle(12, 30, 0))), entry(3, 2, 2, Buffer.from('W\0\0\0')), entry(4, 5, 3, put(angle(45, 15, 0)))]);
  lists.push([entry(0x201, 4, 1, put(preview)), entry(0x202, 4, 1, number(preview.length, 4))]);
  return Buffer.concat([Buffer.from(little ? 'II*\0' : 'MM\0*', 'latin1'), number(8, 4),
    ...lists.flatMap((list, i) => [number(list.length, 2), ...list, number(i ? 0 : starts[3], 4)]), ...extra]);
}
export function jpegWithExif(jpeg, block) {
  const size = Buffer.alloc(2);
  size.writeUInt16BE(block.length + 8);
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1]), size, Buffer.from('Exif\0\0'), block, jpeg.subarray(2)]);
}

// Two solid 4 by 4 frames, or one.
export function gif(frames = 2) {
  const frame = color => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 4, 0, 4, 0, 0, 2,
    // Clear codes keep every code three bits wide.
    ...(() => {
      const codes = Array.from({ length: 16 }, (_, i) => i % 2 ? [color] : [4, color]).flat().concat(5);
      const bytes = [];
      codes.forEach((code, i) => { for (let bit = 0; bit < 3; bit++) if (code >> bit & 1) bytes[(i * 3 + bit) >> 3] = (bytes[(i * 3 + bit) >> 3] ?? 0) | 1 << (i * 3 + bit) % 8; });
      const packed = Array.from({ length: Math.ceil(codes.length * 3 / 8) }, (_, i) => bytes[i] ?? 0);
      return [packed.length, ...packed, 0];
    })()];
  return Buffer.from([...Buffer.from('GIF89a'), 4, 0, 4, 0, 0x81, 0, 0, 255, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0, 0,
    ...Array.from({ length: frames }, (_, i) => frame(i % 2)).flat(), 0x3b]);
}

// A profile with Display P3 colors and a plain 2.2 curve.
export function wideProfile() {
  const fixed = values => Buffer.concat(values.map(value => { const out = Buffer.alloc(4); out.writeInt32BE(Math.round(value * 65536)); return out; }));
  const tags = [
    ['wtpt', 'XYZ ', fixed([0.9642, 1, 0.8249])], ['rXYZ', 'XYZ ', fixed([0.51512, 0.2412, -0.00105])],
    ['gXYZ', 'XYZ ', fixed([0.29198, 0.69225, 0.04189])], ['bXYZ', 'XYZ ', fixed([0.1571, 0.06657, 0.78407])],
    ...['rTRC', 'gTRC', 'bTRC'].map(name => [name, 'curv', Buffer.concat([u32(1), Buffer.from([2, 0x33, 0, 0])])]),
  ].map(([name, type, data]) => [name, Buffer.concat([Buffer.from(type), u32(0), data])]);
  let at = 132 + tags.length * 12;
  const table = tags.map(([name, data]) => { at += data.length; return Buffer.concat([Buffer.from(name), u32(at - data.length), u32(data.length)]); });
  const head = Buffer.alloc(128);
  head.writeUInt32BE(at, 0);
  head.writeUInt32BE(0x02400000, 8);
  head.write('mntrRGB XYZ ', 12);
  head.write('acsp', 36);
  fixed([0.9642, 1, 0.8249]).copy(head, 68);
  return Buffer.concat([head, u32(tags.length), ...table, ...tags.map(([, data]) => data)]);
}

export function noise(length, seed = 7) {
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i++) out[i] = (seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 24;
  return out;
}

// Smooth shapes with a little texture, like a photo.
function scene(width, height) {
  const out = Buffer.alloc(width * height * 3);
  const grain = noise(width * height);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const extra = (grain[y * width + x] & 7) - 4 + (Math.hypot(x - width / 2, y - height / 2) < height / 4 ? 50 : 0);
    out[i++] = 90 + 70 * Math.sin(x / 37) + extra;
    out[i++] = 100 + 60 * Math.cos(y / 29) + extra;
    out[i++] = 110 + 50 * Math.sin((x + y) / 51) + extra;
  }
  return out;
}

async function encode(page, source, type, quality) {
  return Buffer.from(await page.evaluate(async ([data, type, quality]) => {
    const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(data), char => char.charCodeAt(0))]));
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    canvas.getContext('2d').drawImage(picture, 0, 0);
    return [...new Uint8Array(await (await canvas.convertToBlob({ type, quality })).arrayBuffer())];
  }, [source.toString('base64'), type, quality]));
}
async function decode(page, data) {
  const { width, height, text } = await page.evaluate(async data => {
    const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(data), char => char.charCodeAt(0))]));
    const context = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
    context.drawImage(picture, 0, 0);
    const pixels = context.getImageData(0, 0, picture.width, picture.height).data;
    let text = '';
    for (let i = 0; i < pixels.length; i += 32768) text += String.fromCharCode(...pixels.subarray(i, i + 32768));
    return { width: picture.width, height: picture.height, text: btoa(text) };
  }, Buffer.from(data).toString('base64'));
  const pixels = Buffer.from(text, 'base64');
  return { width, height, pixels, at: (x, y) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)] };
}

const close = (actual, expected, by, message) => assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) <= by), `${message}: ${actual} instead of ${expected}`);
const open = (page, ...files) => page.setInputFiles('#files', files);
const done = page => page.waitForSelector('#download:enabled', { timeout: 30000 });
const choose = async (page, name, value, form = '#shared') => page.locator(`${form} [name=${name}]`).selectOption(String(value));
async function download(page, id = '#download') {
  const [saved] = await Promise.all([page.waitForEvent('download'), page.click(id)]);
  return { name: saved.suggestedFilename(), data: readFileSync(await saved.path()) };
}
async function fresh(page, side = 0, format = 'png') {
  if (await page.isVisible('#clear')) await page.click('#clear');
  await page.evaluate(([side, format]) => {
    for (const [name, value] of Object.entries({ side, format, limit: 0, quality: 80 })) document.querySelector(`#shared [name=${name}]`).value = value;
    document.querySelector('#shared').dispatchEvent(new Event('input'));
    if (!document.querySelector('#strip').checked) document.querySelector('#strip').click();
  }, [side, format]);
}

export async function check(page, requests) {
  // Only the worker that needs WebAssembly may run it.
  // The unit tests also load this file, before anything is built.
  const { headers } = await import('./headers.mjs');
  const policy = path => headers(path)['Content-Security-Policy'];
  assert.match(policy('assets/image-worker-a_B-9.js'), /script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'$/);
  for (const path of ['images.html', 'json.html', 'assets/images-abc.js', 'assets/regex-worker-abc.js', 'index.html']) assert.doesNotMatch(policy(path), /wasm|unsafe/, path);
  assert.equal(policy('images.html'), policy('json.html'));

  await page.waitForSelector('#start');
  assert.equal(await page.isVisible('#work'), false);
  const avif = () => requests.filter(url => /avif/.test(url)).length;

  // Every Exif orientation: corners of red, green, blue and yellow blocks. Each entry
  // says where the stored corners belong, in the order given by the Exif standard.
  const blocks = Buffer.alloc(96 * 64 * 3);
  const colors = [[220, 30, 30], [30, 200, 30], [30, 30, 220], [220, 220, 30]];
  for (let y = 0; y < 64; y++) for (let x = 0; x < 96; x++) blocks.set(colors[(y >= 32) * 2 + (x >= 48)], (y * 96 + x) * 3);
  const jpeg = await encode(page, png(96, 64, 2, blocks), 'image/jpeg', 1);
  const upright = [[0, 1, 2, 3], [1, 0, 3, 2], [3, 2, 1, 0], [2, 3, 0, 1], [0, 2, 1, 3], [2, 0, 3, 1], [3, 1, 2, 0], [1, 3, 0, 2]];
  const isUpright = ({ width, height, at }, corners, message) => {
    corners.forEach((color, i) => close(at(i % 2 ? width - 12 : 12, i > 1 ? height - 12 : 12), [...colors[color], 255], 12, `${message}, corner ${i}`));
  };
  await fresh(page);
  await open(page, ...upright.map((_, i) => file(`turn-${i + 1}.jpg`, jpegWithExif(jpeg, tiff({ orientation: i + 1, little: i % 2 === 0, place: i < 3 })))));
  await page.waitForSelector('#cards li:nth-child(8)');
  await done(page);
  assert.match(await page.innerText('#strip-text'), /^3 photos say where they were taken\. The copies won’t\.$/);
  let zip = unzipSync((await download(page)).data);
  for (const [i, corners] of upright.entries()) {
    const data = zip[`turn-${i + 1}.png`];
    const picture = await decode(page, data);
    assert.deepEqual([picture.width, picture.height], i < 4 ? [96, 64] : [64, 96]);
    isUpright(picture, corners, 'Orientation ' + (i + 1));
    assert.equal(readExif(data), null);
  }

  // Kept details describe the upright copy and drop the old preview.
  await page.uncheck('#strip');
  assert.match(await page.innerText('#strip-text'), /^The copies of 3 photos will say where they were taken\.$/);
  for (const format of ['jpg', 'webp', 'png']) {
    await choose(page, 'format', format);
    await done(page);
    zip = unzipSync((await download(page)).data);
    for (const [i, corners] of upright.entries()) {
      const data = zip[`turn-${i + 1}.${format}`];
      const exif = readExif(data);
      assert.equal(exif.orientation, 1);
      assert.equal(exif.make, 'Example');
      assert.equal(exif.latitude, i < 3 ? 12.5 : undefined);
      assert.ok(!Buffer.from(data).includes('PREVIEW'));
      if (i === 5) isUpright(await decode(page, data), corners, format + ' with details');
    }
  }
  assert.equal(avif(), 0);
  await choose(page, 'format', 'avif');
  await done(page);
  assert.ok(avif() > 0);
  assert.match(await page.innerText('#strip-text'), /can’t hold these details/);
  assert.match(await page.innerText('#notes'), /can’t hold the camera details/);

  // Crops and turns are exact to the pixel in a lossless copy.
  const [width, height] = [200, 120];
  const pixels = noise(width * height * 3);
  await fresh(page);
  await open(page, file('exact.png', png(width, height, 2, pixels)));
  await done(page);
  const same = (picture, from) => {
    for (let y = 0; y < picture.height; y++) for (let x = 0; x < picture.width; x++) {
      const [sx, sy] = from(x, y);
      const start = (sy * width + sx) * 3;
      assert.deepEqual(picture.at(x, y), [...pixels.subarray(start, start + 3), 255]);
    }
  };
  const whole = await decode(page, (await download(page)).data);
  assert.deepEqual([whole.width, whole.height], [width, height]);
  same(whole, (x, y) => [x, y]);
  // The crop box is ready at once, before the preview is drawn.
  assert.equal(await page.evaluate(() => {
    document.querySelector('#start-crop').click();
    return document.querySelector('#crop-size').textContent;
  }), '200 × 120 px');
  await page.focus('[data-corner=nw]');
  for (const key of ['Shift+ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowDown']) await page.keyboard.press(key);
  await page.focus('[data-corner=se]');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.focus('#crop-move');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.innerText('#crop-size'), '158 × 114 px');
  await page.click('#apply-crop');
  await done(page);
  same(await decode(page, (await download(page)).data), (x, y) => [x + 24, y + 6]);
  await page.click('#rotate');
  await done(page);
  const turned = await decode(page, (await download(page)).data);
  assert.deepEqual([turned.width, turned.height], [114, 158]);
  same(turned, (x, y) => [24 + y, 6 + 113 - x]);
  // Shaped crops follow the mouse and keep their shape. Escape leaves things as they were.
  await page.click('#start-crop');
  await page.click('[data-ratio="1"]');
  assert.equal(await page.innerText('#crop-size'), '120 × 120 px');
  const corner = await page.locator('[data-corner=se]').boundingBox();
  await page.mouse.move(corner.x + 22, corner.y + 22);
  await page.mouse.down();
  await page.mouse.move(corner.x + 2, corner.y - 8, { steps: 3 });
  await page.mouse.up();
  const [across, down] = (await page.innerText('#crop-size')).match(/\d+/g).map(Number);
  assert.ok(across === down && across < 120 && across > 40, `${across} × ${down}`);
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#crop'), false);
  await page.click('#reset');
  await done(page);
  same(await decode(page, (await download(page)).data), (x, y) => [x, y]);

  // Lossy copies stay close to the source, with no shift in color.
  const [w, h] = [480, 320];
  const photo = scene(w, h);
  await fresh(page);
  await open(page, file('scene.png', png(w, h, 2, photo)));
  for (const [format, least] of [['jpg', 33], ['webp', 33], ['avif', 33], ['png', Infinity]]) {
    await choose(page, 'format', format);
    await done(page);
    const { name, data } = await download(page);
    assert.equal(name, 'scene.' + format);
    const copy = await decode(page, data);
    let error = 0;
    const shift = [0, 0, 0];
    for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) {
      const gap = copy.pixels[i * 4 + c] - photo[i * 3 + c];
      error += gap * gap;
      shift[c] += gap / (w * h);
    }
    const ratio = 10 * Math.log10(255 ** 2 / (error / (w * h * 3)));
    assert.ok(ratio >= least, `${format} is ${ratio.toFixed(1)} dB from its source`);
    close(shift, [0, 0, 0], 1, format + ' color shift');
  }
  // Shrinks to the longest side and never enlarges.
  await choose(page, 'side', 1080);
  assert.match(await page.innerText('#info'), /480 × 320/);

  // Unusual sources, with the copy checked in a corner pixel.
  const solid = (color, count) => Buffer.concat(Array(count).fill(Buffer.from(color)));
  const wide = pngChunk('iCCP', Buffer.concat([Buffer.from('p3\0\0', 'latin1'), deflateSync(wideProfile())]));
  await fresh(page, 1600);
  await open(page,
    file('wide.png', png(16, 16, 2, solid([200, 100, 50], 256), { before: [wide] })),
    file('deep.png', png(16, 16, 2, solid([200, 0, 100, 255, 50, 0], 256), { depth: 16 })),
    file('palette.png', png(16, 16, 3, Buffer.alloc(256, 1), { before: [pngChunk('PLTE', Buffer.from([0, 0, 0, 12, 160, 240]))] })),
    file('clear.png', png(16, 16, 6, solid([255, 0, 0, 0], 256))),
    file('half.png', png(16, 16, 6, solid([200, 0, 0, 128], 256))),
    file('moving.gif', gif(2)), file('still.gif', gif(1)));
  await page.waitForSelector('#cards li:nth-child(7)');
  await done(page);
  zip = unzipSync((await download(page)).data);
  const pixel = async name => (await decode(page, zip[name])).at(1, 1);
  close(await pixel('wide.png'), [216, 93, 24, 255], 2, 'Display P3');
  close(await pixel('deep.png'), [200, 100, 50, 255], 1, '16 bits');
  assert.deepEqual(await pixel('palette.png'), [12, 160, 240, 255]);
  assert.equal((await pixel('clear.png'))[3], 0);
  close(await pixel('half.png'), [200, 0, 0, 128], 1, 'Half transparent');
  assert.deepEqual(await pixel('moving.gif'.replace('gif', 'png')), [255, 0, 0, 255]);
  for (const [name, expected] of [['moving', true], ['still', false]]) {
    assert.equal((await page.locator('#cards button', { hasText: name }).innerText()).includes('First frame only'), expected);
  }
  await choose(page, 'format', 'jpg');
  await done(page);
  zip = unzipSync((await download(page)).data);
  close(await pixel('clear.jpg'), [255, 255, 255, 255], 1, 'White background');
  close(await pixel('half.jpg'), [227, 127, 127, 255], 3, 'Half over white');
  await page.locator('#cards button', { hasText: 'clear' }).click();
  await page.getByText('Transparent areas turned white').waitFor();

  // Files that cannot open say why, and the rest still open.
  await fresh(page);
  await open(page, file('IMG_1.heic', Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1')), file('notes.txt', 'hello'), file('empty.png', ''),
    file('ok.png', png(4, 4, 2, noise(48))));
  await page.getByText('IMG_1.heic is a HEIC photo, which this browser can’t open.').first().waitFor();
  assert.match(await page.innerText('#feedback'), /notes\.txt did not open.*empty\.png did not open/);
  assert.equal(await page.locator('#cards li').count(), 1);

  // Size limits, and an honest answer when none works.
  const rough = png(1100, 900, 2, noise(1100 * 900 * 3));
  await fresh(page, 0, 'jpg');
  await open(page, file('rough.png', rough));
  await choose(page, 'limit', 1000000);
  await done(page);
  let size = (await download(page)).data.length;
  assert.ok(size <= 1_000_000 && size > 900_000, String(size));
  assert.match(await page.innerText('#info'), /quality \d\d$/);
  await fresh(page, 0, 'jpg');
  await open(page, file('tight.png', png(300, 200, 2, noise(180000))));
  // The real limits would need a huge picture, which takes too long here.
  await page.evaluate(() => document.querySelector('#shared [name=limit]').append(new Option('2 KB', '2000')));
  await choose(page, 'limit', 2000);
  await done(page);
  assert.match(await page.innerText('#notes'), /Even the lowest quality is .* over your limit/);
  assert.match(await page.innerText('#info'), /→ 300 × 200 px, quality 10$/);

  // A copy that only got larger gives way to the original, unless details have to go.
  const small = await encode(page, png(w, h, 2, photo), 'image/jpeg', .3);
  await fresh(page, 0, 'jpg');
  await open(page, file('small.jpg', small), file('small.JPG', small), file('SMALL.jpeg', jpegWithExif(small, tiff())), file('small-2.jpg', small));
  await page.waitForSelector('#cards li:nth-child(4)');
  await done(page);
  await page.getByText('This copy is larger than the original').waitFor();
  await page.click('#keep-original');
  zip = unzipSync((await download(page)).data);
  assert.deepEqual(Object.keys(zip), ['small.jpg', 'small-3.jpg', 'SMALL-4.jpg', 'small-2.jpg']);
  assert.ok(small.equals(zip['small.jpg']) && !small.equals(zip['small-2.jpg']));
  await page.locator('#cards button', { hasText: 'SMALL.jpeg' }).click();
  await page.getByText('This copy is larger than the original').waitFor();
  assert.equal(await page.isVisible('#keep-original'), false);

  // One image can differ from the batch. The last of several quick changes wins.
  await page.check('#override');
  await choose(page, 'format', 'png', '#own');
  for (const format of ['webp', 'avif', 'webp', 'jpg', 'webp']) await choose(page, 'format', format);
  await done(page);
  zip = unzipSync((await download(page)).data);
  assert.deepEqual(Object.keys(zip), ['small.webp', 'small-3.webp', 'SMALL.png', 'small-2.webp']);
  for (const [name, data] of Object.entries(zip)) assert.equal(Buffer.from(data).toString('latin1', name.endsWith('png') ? 1 : 8, name.endsWith('png') ? 4 : 12), name.endsWith('png') ? 'PNG' : 'WEBP');
  await page.click('.open-in > button');
  assert.equal(await page.locator('.open-in span button strong', { hasText: /^PDF$/ }).count(), 0);
  await page.keyboard.press('Escape');

  // A picture too long for WebP says so instead of failing silently.
  await fresh(page, 0, 'webp');
  await open(page, file('long.png', png(17000, 4, 0, Buffer.alloc(68000))));
  await page.getByText('WebP pictures can’t be longer than').waitFor();
  await choose(page, 'side', 1600);
  await done(page);

  // Clearing drops work that is still running.
  await open(page, file('late.png', rough));
  await page.click('#clear');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('#cards li').count(), 0);
  assert.equal(await page.isVisible('#start'), true);

  // Pasting works, and two JPEGs become two PDF pages.
  await fresh(page, 1600, 'jpg');
  await page.evaluate(async data => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([Uint8Array.from(atob(data), char => char.charCodeAt(0))], 'one.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, png(w, h, 2, photo).toString('base64'));
  await page.waitForSelector('#cards li');
  await open(page, file('two.png', png(w, h, 2, photo)));
  await page.waitForSelector('#cards li:nth-child(2)');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.click('.open-in > button');
  const [pdf] = await Promise.all([page.waitForEvent('popup'), page.locator('.open-in span button strong', { hasText: /^PDF$/ }).click()]);
  await pdf.getByText('Received from Images.').waitFor();
  await pdf.waitForSelector('#cards li:nth-child(2)');
  assert.equal(await pdf.locator('#cards li').count(), 2);
  assert.match(await pdf.innerText('#name'), /2 files.*2 pages/s);
  await pdf.close();
  await page.click('#clear');
}

export async function checkOffline(page) {
  await open(page, file('offline.png', png(64, 64, 2, noise(64 * 64 * 3))));
  for (const format of ['jpg', 'webp', 'png', 'avif']) {
    await choose(page, 'format', format);
    await done(page);
    assert.equal((await download(page)).name, 'offline.' + format);
  }
  await page.click('#clear');
}
