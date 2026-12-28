import type { PDFDocument } from '@cantoo/pdf-lib';
import { assemble, describe, lock, open, save, unsign, type Lock, type Page, type Source } from './document.ts';
import { fit, setting } from './fit.ts';
import { pictures, shrink, type Picture } from './images.ts';

export type Input = { sources: Source[]; pages: Page[] | null; lock: Lock | null };
export type Choice = { limit: number } | { level: number };
export type Option = { level: number; dpi: number; size: number };
export type Compressed = {
  bytes: Uint8Array<ArrayBuffer>; level: number; dpi: number; changed: number; left: number; original: number; options: Option[];
};
export type Requests = {
  describe: { input: Source; result: ReturnType<typeof describe> };
  assemble: { input: Input; result: { bytes: Uint8Array<ArrayBuffer>; notes: string[] } };
  load: { input: Input; result: null };
  compress: { input: Choice; result: Compressed };
};
export type Request = { [K in keyof Requests]: { type: K; input: Requests[K]['input'] } }[keyof Requests];
export type Reply = { type: 'progress'; label: string; done: number; total: number } | { type: 'done'; result: unknown } | { type: 'error' };

type Loaded = { doc: PDFDocument; lock: Lock | null; found: Picture[]; left: number; fixed: number; sample: Picture[]; estimates: Map<number, number> };
let loaded: Loaded | undefined;

const post = (reply: Reply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer });
const progress = (label: string, done: number, total: number) => post({ type: 'progress', label, done, total });
const total = (list: Picture[]) => list.reduce((sum, { stream }) => sum + stream.contents.length, 0);

const seal = async (bytes: Uint8Array, key: Lock | null) => (key ? await lock(bytes, key) : bytes) as Uint8Array<ArrayBuffer>;
const finish = async (doc: PDFDocument, key: Lock | null) => seal(await save(doc), key);

async function load({ sources, pages, lock: key }: Input) {
  const doc = await open(pages ? { ...sources[0], bytes: (await assemble(sources, pages)).bytes } : sources[0]);
  unsign(doc);
  const { found, left } = pictures(doc);
  const fixed = (await finish(doc, key)).length - total(found);
  // Estimate from a few images spread through the document.
  const step = Math.max(1, found.length / 6);
  const sample = Array.from({ length: Math.min(6, found.length) }, (_, i) => found[Math.floor(i * step)]);
  loaded = { doc, lock: key, found, left, fixed, sample, estimates: new Map() };
}

async function compress(choice: Choice): Promise<Compressed> {
  const { doc, lock: key, found, left, fixed, sample, estimates } = loaded!;
  const original = Math.round(Math.max(0, ...found.map(({ dpi }) => dpi)));
  let tries = 0;
  async function predict(level: number) {
    const known = estimates.get(level);
    if (known !== undefined) return known;
    const { dpi, quality } = setting(level, original);
    let size = 0;
    for (const picture of sample) size += (await shrink(picture, dpi, quality))?.contents.length ?? picture.stream.contents.length;
    progress('Trying quality levels', ++tries, 10);
    const estimate = fixed + (sample.length ? size / total(sample) * total(found) : 0);
    estimates.set(level, estimate);
    return estimate;
  }
  let bytes = new Uint8Array(0);
  let changed = 0;
  async function build(level: number) {
    const { dpi, quality } = setting(level, original);
    changed = 0;
    for (const [i, picture] of found.entries()) {
      progress('Compressing images', i + 1, found.length);
      // Always start again from the original image.
      const smaller = await shrink(picture, dpi, quality);
      if (smaller) changed++;
      doc.context.assign(picture.ref, smaller ?? picture.stream);
    }
    bytes = await finish(doc, key);
    estimates.set(level, bytes.length);
    return bytes.length;
  }
  let level = 'level' in choice ? choice.level : 1;
  if ('level' in choice || !found.length) await build(level);
  else level = await fit(choice.limit, { predict, build });
  const options: Option[] = [];
  if (found.length) for (const preset of [1, 0.25, 0]) options.push({ level: preset, dpi: setting(preset, original).dpi, size: await predict(preset) });
  return { bytes, level, dpi: setting(level, original).dpi, changed, left, original, options };
}

self.addEventListener('message', async ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === 'describe') {
      post({ type: 'done', result: describe(await open(data.input)) });
    } else if (data.type === 'assemble') {
      const made = await assemble(data.input.sources, data.input.pages!);
      const { notes } = made;
      const bytes = await seal(made.bytes, data.input.lock);
      post({ type: 'done', result: { bytes, notes } }, [bytes.buffer]);
    } else if (data.type === 'load') {
      await load(data.input);
      post({ type: 'done', result: null });
    } else {
      const result = await compress(data.input);
      post({ type: 'done', result }, [result.bytes.buffer]);
    }
  } catch {
    // Messages from the parser can quote the document, so none leave the worker.
    post({ type: 'error' });
  }
});
