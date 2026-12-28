import jsQR from 'jsqr';
import { decodeQRBatch, type DecodeOpts } from 'qr/decode.js';

type Draw = (scale: number, background: string) => ImageData | null;

async function decode(image: ImageData) {
  const { width, height } = image;
  const options = { effort: Infinity, timeLimit: Infinity, maxSize: { width, height } };
  const read = async (more?: DecodeOpts) =>
    (await decodeQRBatch([image], { ...options, ...more }))[0].filter(text => typeof text === 'string');
  const texts = await read();
  // Old encoders write Latin-1 without saying so. Those bytes are rarely valid UTF-8.
  if (!texts.some(text => text.includes('\ufffd'))) return texts;
  return read({ textDecoder: bytes => {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder('windows-1252').decode(bytes);
    }
  } });
}

// Finds the different texts in one image. `draw` returns it at a scale, on a
// background that shows through transparent parts, or null when that is too big.
export async function readCodes(draw: Draw) {
  const full = draw(1, '#fff')!;
  const clear = draw(1, '#000')!.data;
  const backgrounds = full.data.every((value, i) => value === clear[i]) ? ['#fff'] : ['#fff', '#000'];
  const found = new Set<string>();
  for (const background of backgrounds) {
    // Half size finds codes that are blurry or grainy at full size. The rest are second chances.
    for (const scale of [1, .5, .75, 1.5, .35, .25]) {
      if (found.size && scale !== .5) continue;
      const image = draw(scale, background);
      if (image) for (const text of await decode(image)) found.add(text);
    }
  }
  if (found.size) return [...found].filter(Boolean);
  // The slower reader also knows Japanese kanji codes and steep angles, one code at a time.
  const side = Math.max(full.width, full.height);
  for (const background of backgrounds) {
    for (const limit of [700, 1000]) {
      const image = draw(Math.min(1, limit / side), background)!;
      const text = jsQR(image.data, image.width, image.height)?.data;
      if (text) return [text];
      if (side <= limit) break;
    }
  }
  return [];
}
