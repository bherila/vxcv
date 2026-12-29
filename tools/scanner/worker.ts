import { PDFDocument } from '@cantoo/pdf-lib';
import { detect, straighten, type Corners, type Mode } from './geometry.ts';

export type Request = { type: 'photo'; file: File } | { type: 'pdf'; pages: Blob[] } |
  { type: 'preview' | 'save'; version: number; corners: Corners; mode: Mode; turn: number };
export type Reply = { type: 'photo'; bitmap: ImageBitmap; detected: Corners | null } |
  { type: 'preview'; version: number; bitmap: ImageBitmap } |
  { type: 'save'; file: Blob } | { type: 'pdf'; file: File } | { type: 'error'; task: Request['type'] };

const send = (data: Reply) => self.postMessage(data, { transfer: 'bitmap' in data ? [data.bitmap] : [] });
let source: ImageData | undefined;

async function prepare(file: File) {
  const original = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2600 / Math.max(original.width, original.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(original.width * scale)), Math.max(1, Math.round(original.height * scale)));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(original, 0, 0, canvas.width, canvas.height);
    source = ctx.getImageData(0, 0, canvas.width, canvas.height);
    send({ type: 'photo', detected: detect(source), bitmap: canvas.transferToImageBitmap() });
  } finally {
    original.close();
  }
}

async function pdf(pages: Blob[]) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (const file of pages) {
    const image = await doc.embedJpg(await file.arrayBuffer());
    const { width, height } = image.scale(792 / Math.max(image.width, image.height));
    doc.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  return new File([await doc.save() as Uint8Array<ArrayBuffer>], 'scan.pdf', { type: 'application/pdf' });
}

self.addEventListener('message', async ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === 'photo') return await prepare(data.file);
    if (data.type === 'pdf') return send({ type: 'pdf', file: await pdf(data.pages) });
    const page = straighten(source!, data.corners, data.mode, data.type === 'preview' ? 850 : 2400);
    const pixels = new OffscreenCanvas(page.width, page.height);
    pixels.getContext('2d')!.putImageData(page, 0, 0);
    let rotated = pixels;
    if (data.turn) {
      rotated = data.turn % 2 ? new OffscreenCanvas(page.height, page.width) : new OffscreenCanvas(page.width, page.height);
      const ctx = rotated.getContext('2d')!;
      ctx.translate(rotated.width / 2, rotated.height / 2);
      ctx.rotate(data.turn * Math.PI / 2);
      ctx.drawImage(pixels, -page.width / 2, -page.height / 2);
    }
    if (data.type === 'preview') send({ type: 'preview', bitmap: rotated.transferToImageBitmap(), version: data.version });
    else send({ type: 'save', file: await rotated.convertToBlob({ type: 'image/jpeg', quality: .91 }) });
  } catch {
    send({ type: 'error', task: data.type });
  }
});
