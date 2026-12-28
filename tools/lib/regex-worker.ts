import { applyEdits, ExportTooLarge, Search } from './regex-search.ts';
import type { Reply, Request } from './regex-client.ts';

let text = '';
let search: Search | undefined;
let current = 0;
let stopped = 0;

function reply(message: Reply, transfer: Transferable[] = []) {
  self.postMessage(message, { transfer });
}

// Work in short slices. New messages, including a newer scan, run in between.
async function drive<T>(id: number, work: Generator<void, T>, report?: () => void) {
  let deadline = performance.now() + 40;
  for (let n = 1; ; n++) {
    const step = work.next();
    if (step.done) return step.value;
    if (n % 32 && !report) continue;
    if (performance.now() < deadline) continue;
    report?.();
    await new Promise(resolve => setTimeout(resolve));
    if (id !== current) return;
    if (report && stopped === id) return;
    deadline = performance.now() + 40;
  }
}

async function scan(request: Extract<Request, { type: 'scan' }>) {
  const { id, source, flags } = request;
  current = id;
  reply({ type: 'started', id });
  text = request.text ?? applyEdits(text, request.edits ?? []);
  const active = search = new Search(text, source, flags);
  let sent = 0;
  const report = (done = false) => {
    const offsets = active.offsets.slice(sent * 2, active.count * 2);
    sent = active.count;
    reply({ type: 'matches', id, offsets, done, progress: active.progress, capped: active.capped }, [offsets.buffer]);
  };
  await drive(id, active.run(), report);
  if (id === current) report(true);
}

self.addEventListener('message', async ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === 'scan') return await scan(data);
    if (data.id !== current || !search) return;
    if (data.type === 'stop') {
      stopped = data.id;
    } else if (data.type === 'spans') {
      const spans = search.spans(data.from, data.to);
      reply({ type: 'spans', id: data.id, from: data.from, spans }, [spans.buffer]);
    } else if (data.type === 'unique') {
      const rows = await drive(data.id, search.unique(data.group));
      if (rows) reply({ type: 'unique', id: data.id, job: data.job, rows }, [rows.buffer]);
    } else {
      const parts = await drive(data.id, data.format === 'csv'
        ? search.csv(data.delimiter, data.header)
        : search.list(data.group, data.rows));
      if (parts) reply({ type: 'export', id: data.id, job: data.job, blob: new Blob(parts, { type: 'text/plain' }) });
    }
  } catch (error) {
    if (data.type === 'export' && error instanceof ExportTooLarge) {
      return reply({ type: 'export', id: data.id, job: data.job, blob: null });
    }
    reply({ type: 'error', id: data.id, message: error instanceof Error ? error.message : 'Unknown error' });
  }
});
