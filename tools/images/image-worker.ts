import { zipSync } from 'fflate';
import { readExif } from '../lib/exif.ts';
import { fit } from './fit.ts';
import { animated, detailed, formats, kind, refit, withExif, withoutExif, type Format } from './metadata.ts';
import { fitted, matrix, posed, previewSide, stored, upright, type Pose, type Rect } from './shape.ts';

export type Edit = { turn: number; crop: Rect | null };
export type Settings = { side: number; format: Format; quality: number; limit: number };
export type Facts = {
  kind: ReturnType<typeof kind>; width: number; height: number; thumb: ImageBitmap;
  animated: boolean; located: boolean; detailed: boolean;
};
export type Copy = { blob: Blob; width: number; height: number; quality: number; over: boolean; flattened: boolean; left: boolean };
export type Requests = {
  open: { input: { file: Blob }; result: Facts };
  convert: { input: { file: Blob; edit: Edit; settings: Settings; keep: boolean }; result: Copy };
  look: { input: { file: Blob; edit: Edit; copy?: Blob }; result: { before: ImageBitmap; after?: ImageBitmap } };
  zip: { input: { files: Blob[]; names: string[] }; result: Blob };
};
export type Reply = { result: unknown } | { problem: string };

class Problem extends Error {}

const tooLarge = (width: number, height: number) =>
  new Problem(`This device can’t make a picture of ${width.toLocaleString('en')} × ${height.toLocaleString('en')} px. Choose a smaller longest side.`);

// Browsers give a blank canvas instead of an error when it is too large.
function canvas(width: number, height: number) {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  try {
    context!.fillRect(width - 1, height - 1, 1, 1);
    if (context!.getImageData(width - 1, height - 1, 1, 1).data[3] !== 255) throw 0;
  } catch {
    throw tooLarge(width, height);
  }
  context!.clearRect(0, 0, width, height);
  context!.imageSmoothingQuality = 'high';
  return context!;
}

// Every picture is upright from here on, whatever the browser does with orientation tags.
async function decode(file: Blob) {
  let pose = upright();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = kind(bytes);
  const exif = readExif(bytes);
  let source: Blob = file;
  if (type === 'jpg' && (exif?.orientation ?? 1) > 1) {
    pose = upright(exif!.orientation);
    source = new Blob(withoutExif(bytes) as BlobPart[], { type: 'image/jpeg' });
  }
  const bitmap = await createImageBitmap(source);
  return { bytes, type, exif, bitmap, pose };
}

// Draws part of an upright picture at the given size.
function draw(bitmap: ImageBitmap, pose: Pose, crop: Rect | null, width: number, height: number) {
  const whole = posed(bitmap.width, bitmap.height, pose.turn);
  let part = stored(crop ?? { x: 0, y: 0, ...whole }, pose, bitmap.width, bitmap.height);
  const size = posed(width, height, pose.turn);
  let source: ImageBitmap | OffscreenCanvas = bitmap;
  // Some browsers skip pixels when they shrink a lot at once, so go by halves.
  while (part.width >= size.width * 2 && part.height >= size.height * 2) {
    const half = { x: 0, y: 0, width: Math.ceil(part.width / 2), height: Math.ceil(part.height / 2) };
    const context = canvas(half.width, half.height);
    context.drawImage(source, part.x, part.y, part.width, part.height, 0, 0, half.width, half.height);
    if (source instanceof OffscreenCanvas) release(source);
    source = context.canvas;
    part = half;
  }
  const context = canvas(width, height);
  context.imageSmoothingEnabled = part.width !== size.width || part.height !== size.height;
  context.setTransform(...matrix(pose, size.width, size.height));
  context.drawImage(source, part.x, part.y, part.width, part.height, 0, 0, size.width, size.height);
  context.resetTransform();
  if (source instanceof OffscreenCanvas) release(source);
  return context;
}

// Browsers can hold the memory of an unused canvas for a long time.
function release(canvas: OffscreenCanvas) {
  canvas.width = canvas.height = 1;
}

const spun = (pose: Pose, turn: number): Pose => ({ ...pose, turn: (pose.turn + turn) % 360 });

function preview(bitmap: ImageBitmap, pose: Pose, crop: Rect | null, side: number) {
  const { width, height } = crop ?? posed(bitmap.width, bitmap.height, pose.turn);
  const size = fitted(width, height, side);
  return draw(bitmap, pose, crop, size.width, size.height).canvas.transferToImageBitmap();
}

type Encoder = (pixels: ImageData, quality: number) => Uint8Array | null;
const loaded: Partial<Record<Format, Promise<Encoder>>> = {};

// The packages' own entry points can pick builds that need threads, so load the plain ones.
const encoders: Record<Format, () => Promise<Encoder>> = {
  async jpg() {
    const { default: start } = await import('@jsquash/jpeg/codec/enc/mozjpeg_enc.js');
    const { defaultOptions } = await import('@jsquash/jpeg/meta.js');
    const codec = await start({ noInitialRun: true });
    return ({ data, width, height }, quality) => codec.encode(data, width, height, { ...defaultOptions, quality });
  },
  async webp() {
    const { default: start } = await import('@jsquash/webp/codec/enc/webp_enc_simd.js');
    const { defaultOptions } = await import('@jsquash/webp/meta.js');
    const codec = await start({ noInitialRun: true });
    return ({ data, width, height }, quality) => codec.encode(data, width, height, { ...defaultOptions, quality });
  },
  async png() {
    const { default: start, optimise_raw } = await import('@jsquash/oxipng/codec/pkg/squoosh_oxipng.js');
    await start();
    // Higher levels take several times longer and save about 1%.
    return ({ data, width, height }) => optimise_raw(data, width, height, width * height > 4e6 ? 0 : 1, false, false);
  },
  async avif() {
    const { default: start } = await import('@jsquash/avif/codec/enc/avif_enc.js');
    const { defaultOptions } = await import('@jsquash/avif/meta.js');
    const codec = await start({ noInitialRun: true });
    // Speed 8 is over three times faster than the default for nearly the same picture and size.
    return ({ data, width, height }, quality) => codec.encode(data, width, height, { ...defaultOptions, quality: forAvif(quality), speed: 8 });
  },
};

// AVIF counts quality on another scale. This gives about the same visible quality as JPEG
// for each slider position, measured by structural similarity on photos.
const forAvif = (quality: number) => Math.round(quality < 80 ? quality * 0.72 : 57.6 + (quality - 80) * 2);

const seeThrough = ({ data }: ImageData) => {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
};

const jobs: { [K in keyof Requests]: (input: Requests[K]['input']) => Promise<Requests[K]['result']> } = {
  async open({ file }) {
    const { bytes, type, exif, bitmap, pose } = await decode(file).catch(async error => {
      if (kind(new Uint8Array(await file.slice(0, 64).arrayBuffer())) === 'heic') throw new Problem('heic');
      throw error;
    });
    const size = posed(bitmap.width, bitmap.height, pose.turn);
    const thumb = preview(bitmap, pose, null, 320);
    bitmap.close();
    return { ...size, kind: type, thumb, animated: animated(bytes), located: exif?.latitude !== undefined, detailed: detailed(bytes) };
  },

  async look({ file, edit, copy }) {
    const { bitmap, pose } = await decode(file);
    const before = preview(bitmap, spun(pose, edit.turn), edit.crop, previewSide);
    bitmap.close();
    if (!copy) return { before };
    const made = await createImageBitmap(copy);
    const after = preview(made, upright(), null, previewSide);
    made.close();
    return { before, after };
  },

  async convert({ file, edit, settings: { side, format, quality, limit }, keep }) {
    const { exif, bitmap, pose: first } = await decode(file);
    const pose = spun(first, edit.turn);
    const whole = edit.crop ?? posed(bitmap.width, bitmap.height, pose.turn);
    const { width, height } = fitted(whole.width, whole.height, side);
    if (format === 'webp' && Math.max(width, height) > 16383) throw new Problem('WebP pictures can’t be longer than 16,383 px. Choose a smaller longest side or another format.');
    const context = draw(bitmap, pose, edit.crop, width, height);
    bitmap.close();
    let pixels = context.getImageData(0, 0, width, height);
    const flattened = format === 'jpg' && seeThrough(pixels);
    if (flattened) {
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = 'white';
      context.fillRect(0, 0, width, height);
      pixels = context.getImageData(0, 0, width, height);
    }
    release(context.canvas);

    const encode = await (loaded[format] ??= encoders[format]());
    const raw = keep && exif ? refit(exif.raw, width, height, Boolean(edit.crop)) : null;
    let left = false;
    const make = async (level: number) => {
      const bytes = encode(pixels, level);
      if (!bytes) throw tooLarge(width, height);
      const full = raw && withExif(format, bytes, raw, width, height);
      left = Boolean(raw && !full);
      return full || bytes;
    };
    const made = limit && format !== 'png' ? await fit(limit, make) : { quality, bytes: await make(quality) };
    return {
      blob: new Blob([made.bytes as BlobPart], { type: formats[format].type }), width, height, quality: made.quality,
      over: limit > 0 && format !== 'png' && made.bytes.length > limit, flattened, left,
    };
  },

  async zip({ files, names }) {
    const entries = await Promise.all(files.map(async (file, i) => [names[i], new Uint8Array(await file.arrayBuffer())] as const));
    // Pictures are already compressed.
    return new Blob([zipSync(Object.fromEntries(entries), { level: 0 }) as BlobPart], { type: 'application/zip' });
  },
};

self.addEventListener('message', async ({ data }: MessageEvent<{ type: keyof Requests; input: never }>) => {
  try {
    const result = await jobs[data.type](data.input);
    const bitmaps = Object.values(result).filter(value => value instanceof ImageBitmap);
    self.postMessage({ result } satisfies Reply, { transfer: bitmaps });
  } catch (error) {
    self.postMessage({ problem: error instanceof Problem ? error.message : '' } satisfies Reply);
  }
});
