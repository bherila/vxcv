import './ocr.css';
import { createWorker, OEM, type Worker } from 'tesseract.js';
import { corePath, workerPath } from 'virtual:ocr-assets';
import { openIn, receive } from './lib/transfer.ts';
import { byId, copyButton, status } from './lib/ui.ts';

const root = document.querySelector<HTMLElement>('[data-tool=ocr]')!;
const picker = byId<HTMLInputElement>('files');
const progress = byId<HTMLProgressElement>('progress');
const result = byId<HTMLTextAreaElement>('result');
const urls = new Set<string>();
let current: AbortController | undefined;

function clear() {
  current?.abort();
  current = undefined;
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
  byId('batch').textContent = '';
  result.value = '';
  byId('start').hidden = false;
  byId('finished').hidden = byId('session').hidden = progress.hidden = true;
  status();
}

// Let the browser apply photo orientation, flatten transparency onto paper,
// and bound the raster passed to the recognizer. Keep one page at a time.
async function raster(file: File, signal: AbortSignal) {
  const image = await createImageBitmap(file);
  try {
    signal.throwIfAborted();
    const { width, height } = image;
    const scale = Math.min(1, 5000 / Math.max(width, height), Math.sqrt(12_000_000 / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), 'image/png'));
  } finally {
    image.close();
  }
}

async function read(files: File[]) {
  if (!files.length) return;
  if (current || !byId('finished').hidden) return status('Clear this session before reading another set of images.', true);
  if (files.length > 50 || files.reduce((n, file) => n + file.size, 0) > 100_000_000) {
    return status('Choose up to 50 images totalling at most 100 MB.', true);
  }
  current = new AbortController();
  const { signal } = current;
  byId('start').hidden = true;
  byId('session').hidden = byId('cancel').hidden = progress.hidden = false;
  byId('cancel').focus();
  byId('batch').textContent = files.length === 1 ? files[0].name : files.length + ' images';
  status('Loading the English reader…');
  progress.removeAttribute('value');
  let worker: Worker | undefined;
  let index = 0;
  let skipped = 0;
  const pages = [];
  let reject!: (error: unknown) => void;
  const failed = new Promise<never>((_, fail) => { reject = fail; });
  const stop = () => reject(new DOMException('Stopped', 'AbortError'));
  try {
    signal.addEventListener('abort', stop);
    // Supply a same-origin path so the engine never uses a language CDN
    // or writes the model to IndexedDB. The site caches static assets on opt-in.
    const loading = createWorker('eng', OEM.LSTM_ONLY, {
      workerPath, corePath, langPath: '/assets', workerBlobURL: false, cacheMethod: 'none',
      errorHandler: reject,
      logger({ status, progress: fraction }) {
        if (!signal.aborted && status === 'recognizing text') progress.value = (index + fraction) / files.length;
      },
    });
    loading.then(reader => { if (signal.aborted) void reader.terminate(); }, () => {});
    worker = await Promise.race([loading, failed]);
    for (const [i, file] of files.entries()) {
      index = i;
      status('Reading image ' + (i + 1) + ' of ' + files.length + '…');
      progress.value = i / files.length;
      const image = await raster(file, signal).catch(() => null);
      signal.throwIfAborted();
      if (!image) { skipped++; continue; }
      const { data: { text } } = await Promise.race([worker.recognize(image), failed]);
      if (!text.trim()) { skipped++; continue; }
      pages.push(text.trim());
    }
    if (!pages.length) throw new Error();
    result.value = pages.join('\n\n');
    byId('finished').hidden = false;
    byId('cancel').hidden = progress.hidden = true;
    status(skipped ? 'Skipped ' + skipped + ' of ' + files.length + ' images with no readable text.' : 'Text ready.', !!skipped);
    result.focus();
  } catch {
    if (signal.aborted) return;
    byId('start').hidden = false;
    byId('session').hidden = progress.hidden = true;
    byId('batch').textContent = '';
    status(worker ? 'Could not read text. Try a clear, upright image with English print.' : 'Could not load the reader. Check your connection and try again.', true);
    byId('choose').focus();
  } finally {
    signal.removeEventListener('abort', stop);
    if (current?.signal === signal) current = undefined;
    await worker?.terminate();
  }
}

byId('choose').addEventListener('click', () => picker.click());
picker.addEventListener('change', () => {
  void read([...picker.files ?? []]);
  picker.value = '';
});
for (const name of ['cancel', 'clear']) byId(name).addEventListener('click', () => {
  clear();
  if (name === 'cancel') status('Cancelled.');
  byId('choose').focus();
});
root.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  root.classList.add('dropping');
});
root.addEventListener('dragleave', event => { if (!root.contains(event.relatedTarget as Node | null)) root.classList.remove('dropping'); });
root.addEventListener('drop', event => {
  event.preventDefault();
  root.classList.remove('dropping');
  void read([...event.dataTransfer?.files ?? []]);
});
document.addEventListener('paste', event => {
  if (!event.clipboardData?.files.length) return;
  event.preventDefault();
  void read([...event.clipboardData.files]);
});

copyButton('copy', result);
byId('download').addEventListener('click', () => {
  if (!result.value) return status('There is no text to download.', true);
  const url = URL.createObjectURL(new Blob([result.value], { type: 'text/plain;charset=utf-8' }));
  urls.add(url);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'recognized.txt';
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); }, 60_000);
});
openIn(byId('download'), ['text', 'mask', 'regex', 'tokens'], () => ({ text: result.value }));
receive(({ files = [] }) => void read(files));
