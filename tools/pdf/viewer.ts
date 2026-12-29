import { getDocument, PasswordException, PDFWorker, PermissionFlag, VerbosityLevel, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import dataUrl from 'virtual:pdf-data';
import ViewerWorker from './viewer-worker.ts?worker&inline';
import type { Limits } from './engine/document.ts';

export type View = PDFDocumentProxy;

const files = new Map<string, Uint8Array>();
let loading: Promise<void> | undefined;

// Everything PDF.js could ask for later. Afterwards this page needs no network.
export function ready() {
  return loading ??= (async () => {
    const response = await fetch(dataUrl);
    if (!response.ok || !response.body) throw new Error('Missing data');
    const data = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const start = 4 + new DataView(data).getUint32(0, true);
    const index = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, start - 4))) as Record<string, [number, number]>;
    for (const [file, [at, length]] of Object.entries(index)) files.set(file, new Uint8Array(data, start + at, length));
  })().catch(error => {
    loading = undefined;
    throw error;
  });
}

class LocalData {
  async fetch({ filename }: { filename: string }) {
    const data = files.get(filename);
    if (!data) throw new Error('Missing data');
    return data.slice();
  }
}

let port: Worker | undefined;
let worker: PDFWorker | undefined;

export async function openView(data: Uint8Array, password?: string): Promise<View> {
  await ready();
  worker ??= PDFWorker.create({ port: port = new ViewerWorker(), verbosity: VerbosityLevel.ERRORS });
  return getDocument({
    data, password, worker, BinaryDataFactory: LocalData, useWorkerFetch: false,
    cMapUrl: 'local/', standardFontDataUrl: 'local/', wasmUrl: 'local/', iccUrl: 'local/',
    enableXfa: false, verbosity: VerbosityLevel.ERRORS,
  }).promise;
}

export const needsPassword = (error: unknown) => error instanceof PasswordException;

export function closeViews() {
  worker?.destroy();
  port?.terminate();
  worker = port = undefined;
}

export async function limits(view: View): Promise<Limits | undefined> {
  const allowed = await view.getPermissions();
  if (!allowed) return;
  const has = (flag: number) => allowed.has(flag);
  return {
    printing: has(PermissionFlag.PRINT), highQualityPrinting: has(PermissionFlag.PRINT_HIGH_QUALITY),
    modifying: has(PermissionFlag.MODIFY_CONTENTS), copying: has(PermissionFlag.COPY),
    annotating: has(PermissionFlag.MODIFY_ANNOTATIONS), fillingForms: has(PermissionFlag.FILL_INTERACTIVE_FORMS),
    contentAccessibility: has(PermissionFlag.COPY_FOR_ACCESSIBILITY), documentAssembly: has(PermissionFlag.ASSEMBLE),
  };
}

// A thumbnail and an extraction can share a PDF.js page. Keep its decoded
// images alive until the last reader has finished with them.
const readers = new WeakMap<PDFPageProxy, number>();
export async function withPage<T>(view: View, index: number, run: (page: PDFPageProxy) => Promise<T>) {
  const page = await view.getPage(index + 1);
  readers.set(page, (readers.get(page) ?? 0) + 1);
  try {
    return await run(page);
  } finally {
    const remaining = readers.get(page)! - 1;
    readers.set(page, remaining);
    if (!remaining) page.cleanup();
  }
}

// Draw a page at most this many pixels large, whatever its paper size.
export async function draw(view: View, index: number, pixels: number, canvas = document.createElement('canvas'), turn = 0) {
  return withPage(view, index, async page => {
    const rotation = page.rotate + turn;
    const natural = page.getViewport({ scale: 1, rotation });
    const viewport = page.getViewport({ scale: Math.sqrt(pixels / (natural.width * natural.height)), rotation });
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvas, viewport }).promise;
    return { canvas, width: natural.width, height: natural.height };
  });
}
