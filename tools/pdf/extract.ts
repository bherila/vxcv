import { AnnotationMode, ImageKind, OPS, type PDFPageProxy } from 'pdfjs-dist';
import { withPage, type View } from './viewer.ts';

export type Format = 'text' | 'images' | 'pages';
type Raster = { width: number; height: number; bitmap?: ImageBitmap; kind: number; data: Uint8Array };
type Region = { x: number; y: number; w: number; h: number };

export class ExtractionError extends Error {}

const maxPixels = 16_000_000;
const maxSide = 8192;

function canvasFor(width: number, height: number) {
  if (!width || !height || width * height > maxPixels || Math.max(width, height) > maxSide) {
    throw new ExtractionError('This image is too large to extract. Try exporting the whole page instead.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function png(canvas: HTMLCanvasElement) {
  try {
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), 'image/png'));
  } finally {
    canvas.width = canvas.height = 0;
  }
}

async function renderPage(page: PDFPageProxy, signal: AbortSignal) {
  const { width, height } = page.getViewport({ scale: 1 });
  const scale = Math.min(2, Math.sqrt(maxPixels / (width * height)), maxSide / Math.max(width, height));
  const viewport = page.getViewport({ scale });
  const canvas = canvasFor(Math.floor(viewport.width), Math.floor(viewport.height));
  const render = page.render({ canvas, viewport });
  const cancel = () => render.cancel();
  signal.addEventListener('abort', cancel);
  try {
    await render.promise;
    return await png(canvas);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

// PDF.js decodes colors, masks and compression in the preview worker. Some
// browsers receive a bitmap, others receive packed gray, RGB or RGBA samples.
function rasterPng(image: Raster, region?: Region) {
  const { x, y, w, h } = region ?? { x: 0, y: 0, w: image.width, h: image.height };
  const canvas = canvasFor(w, h);
  const context = canvas.getContext('2d')!;
  if (image.bitmap) context.drawImage(image.bitmap, x, y, w, h, 0, 0, w, h);
  else {
    const { kind, data, width } = image;
    const pixels = context.createImageData(w, h);
    const target = pixels.data;
    const channels = kind === ImageKind.RGB_24BPP ? 3 : kind === ImageKind.RGBA_32BPP ? 4 : 0;
    if (!channels && kind !== ImageKind.GRAYSCALE_1BPP) throw new ExtractionError('Could not read this image. Try exporting the whole page.');
    for (let row = 0, at = 0; row < h; row++) {
      for (let col = 0; col < w; col++, at += 4) {
        if (channels) {
          const from = ((y + row) * width + x + col) * channels;
          target[at] = data[from];
          target[at + 1] = data[from + 1];
          target[at + 2] = data[from + 2];
          target[at + 3] = channels === 4 ? data[from + 3] : 255;
        } else {
          const byte = data[(y + row) * Math.ceil(width / 8) + ((x + col) >> 3)];
          const white = byte & (128 >> ((x + col) & 7));
          target[at] = target[at + 1] = target[at + 2] = white ? 255 : 0;
          target[at + 3] = 255;
        }
      }
    }
    context.putImageData(pixels, 0, 0);
  }
  return png(canvas);
}

// Only walk images painted on this page. Walking all document objects would
// include thumbnails and images from pages outside the user's selection.
async function* embedded(page: PDFPageProxy, signal: AbortSignal) {
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
  const seen = new Set<string>();
  for (const [i, op] of fnArray.entries()) {
    signal.throwIfAborted();
    if (op === OPS.paintImageXObject || op === OPS.paintImageXObjectRepeat) {
      const key: string = argsArray[i][0];
      if (seen.has(key)) continue;
      seen.add(key);
      const pool = key.startsWith('g_') ? page.commonObjs : page.objs;
      const image = await new Promise<Raster>((resolve, reject) => pool.get(key, resolve, reject));
      signal.throwIfAborted();
      if (!image) throw new ExtractionError('Could not read this image. Try exporting the whole page.');
      yield rasterPng(image);
    } else if (op === OPS.paintInlineImageXObject) {
      yield rasterPng(argsArray[i][0]);
    } else if (op === OPS.paintInlineImageXObjectGroup) {
      // The renderer packs small inline images into a single canvas.
      for (const area of argsArray[i][1]) {
        signal.throwIfAborted();
        yield rasterPng(argsArray[i][0], area);
      }
    }
  }
}

export async function extract(view: View, pages: number[], format: Format, signal: AbortSignal, report: (done: number) => void) {
  const files: File[] = [];
  const text: string[] = [];
  let size = 0;
  function add(blob: Blob, name: string) {
    size += blob.size;
    if (files.length >= 2000 || size > 100_000_000) throw new ExtractionError('The result exceeds 100 MB or 2,000 images. Select fewer pages.');
    files.push(new File([blob], name + '.png', { type: 'image/png' }));
  }
  for (const [i, index] of pages.entries()) {
    signal.throwIfAborted();
    report(i + 1);
    const name = 'page-' + String(index + 1).padStart(String(view.numPages).length, '0');
    await withPage(view, index, async page => {
      signal.throwIfAborted();
      if (format === 'text') {
        const content = await page.getTextContent();
        const lines = [];
        for (const item of content.items) if ('str' in item) {
          size += item.str.length + Number(item.hasEOL);
          if (size > 10_000_000) throw new ExtractionError('The text exceeds 10 million characters. Select fewer pages.');
          lines.push(item.str);
          if (item.hasEOL) lines.push('\n');
        }
        text.push(lines.join('').trim());
      } else if (format === 'pages') {
        add(await renderPage(page, signal), name);
      } else {
        let n = 0;
        for await (const blob of embedded(page, signal)) add(blob, name + '-image-' + ++n);
      }
    });
  }
  signal.throwIfAborted();
  if (format === 'images' && !files.length) throw new ExtractionError('No embedded images found. Try exporting whole pages.');
  const value = text.join('\n\n').trim();
  if (format === 'text' && !value) throw new ExtractionError('No text layer found. Save the pages as PNG and open them in OCR.');
  return { text: value, files };
}
