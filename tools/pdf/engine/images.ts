import {
  decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFNull, PDFNumber, PDFRawStream, PDFRef, PDFStream,
  type PDFDocument, type PDFObject,
} from '@cantoo/pdf-lib';
import { undoPredictor } from './predictor.ts';

const name = PDFName.of;
export type Matrix = [number, number, number, number, number, number];
export type Picture = { ref: PDFRef; stream: PDFRawStream; width: number; height: number; channels: number; jpeg: boolean; predictor: number; dpi: number };

// Read a content stream far enough to learn how large each image is drawn.
export function* drawings(data: Uint8Array): Generator<{ operator: string; numbers: number[]; name: string }> {
  const space = (c: number) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
  const ends = (c: number) => space(c) || '()<>[]{}/%'.includes(String.fromCharCode(c));
  let numbers: number[] = [];
  let last = '';
  let i = 0;
  while (i < data.length) {
    const c = data[i];
    if (space(c)) { i++; continue; }
    if (c === 37) { while (i < data.length && data[i] !== 10 && data[i] !== 13) i++; continue; }
    if (c === 40) {
      let depth = 0;
      do {
        if (data[i] === 92) i++;
        else if (data[i] === 40) depth++;
        else if (data[i] === 41) depth--;
        i++;
      } while (depth && i < data.length);
      continue;
    }
    const start = i++;
    if (c === 47 || !ends(c)) while (i < data.length && !ends(data[i])) i++;
    if (c !== 47 && ends(c)) continue;
    let word = '';
    for (let j = start; j < i; j++) word += String.fromCharCode(data[j]);
    if (c === 47) last = word.slice(1).replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    else if (/^[-+.\d]/.test(word)) numbers.push(parseFloat(word) || 0);
    else if (word === 'ID') {
      // Inline image data ends at an EI that stands alone.
      for (i++; i < data.length && !(space(data[i]) && data[i + 1] === 69 && data[i + 2] === 73 && (i + 3 >= data.length || space(data[i + 3]))); i++);
      i += 3;
      numbers = [];
    } else {
      yield { operator: word, numbers, name: last };
      numbers = [];
    }
  }
}

export const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];

// The largest size in points at which each image appears.
export function placements(doc: PDFDocument) {
  const { context } = doc;
  const sizes = new Map<PDFRef, [number, number]>();
  const find = (value: PDFObject | undefined) => { const found = context.lookup(value); return found instanceof PDFDict ? found : undefined; };
  const contents = (value: PDFObject | undefined): Uint8Array[] => {
    const found = context.lookup(value);
    if (found instanceof PDFArray) return found.asArray().flatMap(contents);
    if (found instanceof PDFRawStream) return [decodePDFRawStream(found).decode()];
    return [];
  };
  function walk(data: Uint8Array, resources: PDFDict | undefined, start: Matrix, depth: number) {
    const objects = find(resources?.get(name('XObject')));
    if (!objects) return;
    let matrix = start;
    const stack: Matrix[] = [];
    for (const { operator, numbers, name: target } of drawings(data)) {
      if (operator === 'q') stack.push(matrix);
      else if (operator === 'Q') matrix = stack.pop() ?? start;
      else if (operator === 'cm' && numbers.length >= 6) matrix = multiply(numbers.slice(-6) as Matrix, matrix);
      else if (operator === 'Do') {
        const ref = objects.get(name(target));
        const object = context.lookup(ref);
        if (!(object instanceof PDFStream) || !(ref instanceof PDFRef)) continue;
        if (object.dict.get(name('Subtype')) === name('Image')) {
          const size = [Math.hypot(matrix[0], matrix[1]), Math.hypot(matrix[2], matrix[3])];
          const known = sizes.get(ref) ?? [0, 0];
          sizes.set(ref, [Math.max(size[0], known[0]), Math.max(size[1], known[1])]);
        } else if (object instanceof PDFRawStream && depth < 6) {
          const own = context.lookup(object.dict.get(name('Matrix')));
          const values = own instanceof PDFArray ? own.asArray().map(item => (context.lookup(item) as PDFNumber).asNumber()) as Matrix : undefined;
          walk(decodePDFRawStream(object).decode(), find(object.dict.get(name('Resources'))) ?? resources,
            values ? multiply(values, matrix) : matrix, depth + 1);
        }
      }
    }
  }
  for (const { node } of doc.getPages()) {
    const parts = contents(node.get(name('Contents')));
    const data = new Uint8Array(parts.reduce((sum, part) => sum + part.length + 1, 0)).fill(32);
    let used = 0;
    for (const part of parts) { data.set(part, used); used += part.length + 1; }
    const unit = context.lookup(node.get(name('UserUnit')));
    const scale = unit instanceof PDFNumber ? unit.asNumber() : 1;
    walk(data, find(node.getInheritableAttribute(name('Resources'))), [scale, 0, 0, scale, 0, 0], 0);
  }
  return sizes;
}

// Pick out photos and scans in plain gray or RGB. Leave alone everything a new
// JPEG could change by more than sharpness: masks, inks, palettes and bilevel scans.
export function pictures(doc: PDFDocument) {
  const { context } = doc;
  const all = context.enumerateIndirectObjects().filter((entry): entry is [PDFRef, PDFStream] =>
    entry[1] instanceof PDFStream && entry[1].dict.get(name('Subtype')) === name('Image'));
  const masks = new Set(all.flatMap(([, { dict }]) => [dict.get(name('SMask')), dict.get(name('Mask'))]));
  const sizes = placements(doc);
  const found: Picture[] = [];
  let left = 0;
  for (const [ref, stream] of all) {
    if (masks.has(ref)) continue;
    const { dict } = stream;
    const number = (key: string) => { const value = context.lookup(dict.get(name(key))); return value instanceof PDFNumber ? value.asNumber() : 0; };
    const [width, height] = [number('Width'), number('Height')];
    let filter = context.lookup(dict.get(name('Filter')));
    if (filter instanceof PDFArray) filter = filter.size() === 1 ? context.lookup(filter.get(0)) : undefined;
    const channels = colors(doc, dict.get(name('ColorSpace')));
    const jpeg = filter === name('DCTDecode');
    let parameters = context.lookup(dict.get(name('DecodeParms')));
    if (parameters instanceof PDFArray) parameters = parameters.size() === 1 ? context.lookup(parameters.get(0)) : parameters;
    if (parameters === PDFNull) parameters = undefined;
    const matte = context.lookup(dict.get(name('SMask')));
    const predictor = predictorOf(doc, parameters, width, channels);
    const usable = stream instanceof PDFRawStream && channels && number('BitsPerComponent') === 8 && width * height <= 120_000_000 &&
      !dict.has(name('Mask')) && !dict.has(name('Decode')) && !dict.has(name('ImageMask')) &&
      !(matte instanceof PDFStream && matte.dict.has(name('Matte'))) &&
      (jpeg ? !parameters && jpegChannels(stream.contents) === channels : predictor && filter === name('FlateDecode'));
    if (!usable) { left++; continue; }
    if (stream.contents.length < 8192) continue;
    const size = sizes.get(ref);
    // The size of an image drawn some other way is unknown, so it keeps its pixels.
    const dpi = size && size[0] && size[1] ? Math.min(width / size[0], height / size[1]) * 72 : 0;
    found.push({ ref, stream, width, height, channels, jpeg, predictor, dpi });
  }
  return { found, left };
}

// Settings that disagree with the image give 0, so the image stays as it is.
function predictorOf({ context }: PDFDocument, parameters: PDFObject | undefined, width: number, channels: number) {
  if (!parameters) return 1;
  if (!(parameters instanceof PDFDict)) return 0;
  const number = (key: string, normal: number) => {
    if (!parameters.has(name(key))) return normal;
    const value = context.lookup(parameters.get(name(key)));
    return value instanceof PDFNumber ? value.asNumber() : 0;
  };
  const predictor = number('Predictor', 1);
  if (predictor === 1) return 1;
  const known = predictor === 2 || (predictor >= 10 && predictor <= 15);
  return known && number('Columns', 1) === width && number('Colors', 1) === channels && number('BitsPerComponent', 8) === 8 ? predictor : 0;
}

function colors(doc: PDFDocument, value: PDFObject | undefined): number {
  const { context } = doc;
  const space = context.lookup(value);
  const kind = space instanceof PDFArray ? context.lookup(space.get(0)) : space;
  if (kind === name('DeviceGray') || kind === name('CalGray')) return 1;
  if (kind === name('DeviceRGB') || kind === name('CalRGB')) return 3;
  if (kind !== name('ICCBased')) return 0;
  const profile = context.lookup((space as PDFArray).get(1));
  const count = profile instanceof PDFStream ? context.lookup(profile.dict.get(name('N'))) : undefined;
  const channels = count instanceof PDFNumber ? count.asNumber() : 0;
  return channels === 1 || channels === 3 ? channels : 0;
}

function jpegChannels(bytes: Uint8Array) {
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return bytes[at + 4] === 8 ? bytes[at + 9] : 0;
    if (marker === 0xda) return 0;
    at += marker === 0xff ? 1 : 2 + (bytes[at + 2] << 8 | bytes[at + 3]);
  }
  return 0;
}

async function decode({ stream, width, height, channels, jpeg, predictor }: Picture) {
  if (jpeg) return createImageBitmap(new Blob([stream.contents as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), { imageOrientation: 'none', colorSpaceConversion: 'none' });
  const raw = undoPredictor(decodePDFRawStream(stream).decode(), predictor, width, height, channels);
  if (!raw) return null;
  const image = new ImageData(width, height);
  for (let i = 0, j = 0; j < image.data.length; j += 4, i += channels) {
    image.data[j] = raw[i];
    image.data[j + 1] = raw[channels === 3 ? i + 1 : i];
    image.data[j + 2] = raw[channels === 3 ? i + 2 : i];
    image.data[j + 3] = 255;
  }
  return createImageBitmap(image);
}

// Returns nothing when the new JPEG is no smaller.
export async function shrink(picture: Picture, dpi: number, quality: number) {
  const bitmap = await decode(picture).catch(() => null);
  if (!bitmap) return null;
  const scale = picture.dpi ? Math.min(1, dpi / picture.dpi) : 1;
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { alpha: false })!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
  if (bytes.length >= picture.stream.contents.length) return null;
  const dict = picture.stream.dict.clone();
  dict.set(name('Width'), PDFNumber.of(width));
  dict.set(name('Height'), PDFNumber.of(height));
  dict.set(name('Filter'), name('DCTDecode'));
  dict.delete(name('DecodeParms'));
  // Canvas always writes three channels.
  if (picture.channels === 1) dict.set(name('ColorSpace'), name('DeviceRGB'));
  return PDFRawStream.of(dict, bytes);
}
