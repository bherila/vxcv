import type { ChangeSet } from '@codemirror/state';
import type { Edit } from './regex-search.ts';

type Export = { format: 'csv'; delimiter: string; header: string[] | null } |
  { format: 'list'; group: number; rows: Uint32Array | null };
export type Request =
  { type: 'scan'; id: number; source: string; flags: string; text?: string; edits?: Edit[] } |
  { type: 'stop'; id: number } |
  { type: 'spans'; id: number; from: number; to: number } |
  { type: 'unique'; id: number; job: number; group: number } |
  { type: 'export'; id: number; job: number } & Export;
export type Matches = { type: 'matches'; id: number; offsets: Uint32Array; done: boolean; progress: number; capped: boolean };
export type Reply = Matches |
  { type: 'started'; id: number } |
  { type: 'spans'; id: number; from: number; spans: Int32Array } |
  { type: 'unique'; id: number; job: number; rows: Uint32Array } |
  { type: 'export'; id: number; job: number; blob: Blob | null } |
  { type: 'error'; id: number; message: string };

type Handlers = {
  text(): string; // the text to search, before any edits still pending
  matches(reply: Matches): void;
  spans(from: number, spans: Int32Array): void;
  failed(message: string): void;
};

// A regular expression cannot be interrupted, so a runaway pattern ends with
// its worker. The next scan starts a new one and sends the text again.
const silence = 10_000;
const patience = 500;

export function regexClient(handlers: Handlers) {
  let worker: Worker | undefined;
  let synced = false;
  let pending: ChangeSet | undefined;
  let busy = false;
  let id = 0;
  let jobs = 0;
  let watchdog = 0;
  let nudge = 0;
  const waiting = new Map<number, (value: never) => void>();

  function settle() {
    for (const resolve of waiting.values()) resolve(undefined as never);
    waiting.clear();
  }

  function kill() {
    worker?.terminate();
    worker = undefined;
    synced = busy = false;
    window.clearTimeout(watchdog);
    window.clearTimeout(nudge);
    settle();
  }

  function fail(message: string) {
    kill();
    id++;
    handlers.failed(message);
  }

  function watch() {
    window.clearTimeout(watchdog);
    if (busy) watchdog = window.setTimeout(fail, silence, 'This pattern took too long, so it was stopped. Simplify it or use less text.');
  }

  function start() {
    const instance = new Worker(new URL('./regex-worker.ts', import.meta.url), { type: 'module' });
    instance.addEventListener('error', () => fail('Could not run the search. Reload this page to try again.'));
    instance.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
      if (data.id !== id) return;
      window.clearTimeout(nudge);
      if (data.type === 'error') return fail('The search stopped: ' + data.message);
      if (data.type === 'matches') {
        busy = !data.done;
        handlers.matches(data);
      } else if (data.type === 'spans') {
        handlers.spans(data.from, data.spans);
      } else if (data.type !== 'started') {
        waiting.get(data.job)?.((data.type === 'unique' ? data.rows : data.blob) as never);
        waiting.delete(data.job);
      }
      watch();
    });
    return instance;
  }

  function send(request: Request) {
    worker?.postMessage(request);
  }

  function ask<T>(request: (job: number) => Request) {
    return new Promise<T | undefined>(resolve => {
      if (!worker) return resolve(undefined);
      waiting.set(++jobs, resolve as (value: never) => void);
      send(request(jobs));
    });
  }

  function scan(source: string, flags: string) {
    const interrupts = busy;
    settle();
    worker ??= start();
    const edits: Edit[] = [];
    pending?.iterChanges((from, to, _start, _end, insert) => { edits.push([from, to, insert.toString()]); });
    send({ type: 'scan', id: ++id, source, flags, ...(synced ? { edits } : { text: handlers.text() }) });
    synced = true;
    pending = undefined;
    busy = true;
    window.clearTimeout(nudge);
    // Replace a worker that is stuck on the previous pattern.
    if (interrupts) nudge = window.setTimeout(() => {
      const later = pending;
      const replaced = !synced;
      kill();
      scan(source, flags);
      pending = later;
      if (replaced) synced = false;
    }, patience);
    watch();
  }

  return {
    scan,
    edit(changes: ChangeSet) { pending = pending ? pending.compose(changes) : changes; },
    replace() { synced = false; pending = undefined; },
    // Ignore anything still to come from the current scan.
    cancel() {
      if (busy || waiting.size) kill();
      settle();
      id++;
    },
    stop() {
      send({ type: 'stop', id });
      window.clearTimeout(nudge);
      nudge = window.setTimeout(fail, patience, 'The search was stopped.');
    },
    spans(from: number, to: number) { send({ type: 'spans', id, from, to }); },
    unique: (group: number) => ask<Uint32Array>(job => ({ type: 'unique', id, job, group })),
    export: (options: Export) => ask<Blob | null>(job => ({ type: 'export', id, job, ...options })),
  };
}
