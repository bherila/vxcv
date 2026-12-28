import { receive } from './lib/transfer.ts';
import { byId, status } from './lib/ui.ts';

const input = byId<HTMLTextAreaElement>('source');
const encoding = byId<HTMLSelectElement>('encoding');
const count = byId('count');
let worker: Worker | undefined;
let timer: number;
let latest = 0;

function failed() {
  worker?.terminate();
  worker = undefined;
  count.textContent = '—';
  status('Could not run the local tokenizer. Reload this page to try again.', true);
}

function startWorker() {
  const instance = new Worker(new URL('./lib/token-worker.ts', import.meta.url), { type: 'module' });
  instance.addEventListener('error', failed);
  instance.addEventListener('message', ({ data }) => {
    if (data.id !== latest) return;
    if (data.count === null) return failed();
    count.textContent = data.count.toLocaleString();
    status();
  });
  return instance;
}

function schedule() {
  const id = ++latest;
  window.clearTimeout(timer);
  const bytes = new TextEncoder().encode(input.value).length;
  byId('size').textContent = bytes.toLocaleString() + (bytes === 1 ? ' byte' : ' bytes');
  count.textContent = bytes ? '…' : '0';
  status();
  if (!bytes) {
    worker?.terminate();
    worker = undefined;
    return;
  }
  timer = window.setTimeout(() => {
    try {
      worker ??= startWorker();
      status('Counting locally…');
      worker.postMessage({ id, text: input.value, encoding: encoding.value });
    } catch {
      failed();
    }
  }, 180);
}

input.addEventListener('input', schedule);
encoding.addEventListener('change', schedule);
byId('clear').addEventListener('click', () => {
  input.value = '';
  schedule();
  input.focus();
});
schedule();
receive(({ text = '' }) => {
  input.value = text;
  schedule();
});
