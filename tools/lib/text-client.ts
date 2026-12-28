import type { Text } from '@codemirror/state';
import { chunk, pause } from './text-chunks.ts';
import type { Counts, Effect, Step } from './text-steps.ts';

export type Request =
  { type: 'text'; first: boolean; text: string } |
  { type: 'run'; id: number; steps: Step[]; lineBreak: string; size: number };
export type Done = { before: Counts; after: Counts; effects: Effect[]; blob: Blob };
export type Reply =
  { type: 'progress'; id: number; step: number } |
  { type: 'part'; id: number; text: string } |
  { type: 'done'; id: number } & Done |
  { type: 'failed'; id: number; tooLong: boolean };

type Handlers = {
  progress(step: number): void;
  part(text: string): void;
  done(result: Done): void;
  failed(message: string): void;
};

// Nothing can interrupt a regular expression, so a runaway one ends with its worker.
const silence = 10_000;

export function textClient(handlers: Handlers) {
  let worker: Worker | undefined;
  let sent: Text | undefined;
  let busy = false;
  let id = 0;
  let watchdog = 0;

  function stop() {
    window.clearTimeout(watchdog);
    id++;
    if (!busy) return;
    worker?.terminate();
    worker = sent = undefined;
    busy = false;
  }

  function fail(message: string) {
    stop();
    handlers.failed(message);
  }

  function watch() {
    window.clearTimeout(watchdog);
    watchdog = window.setTimeout(fail, silence, 'This step took too long, so it was stopped. Simplify its pattern or use less text.');
  }

  function start() {
    const instance = new Worker(new URL('./text-worker.ts', import.meta.url), { type: 'module' });
    instance.addEventListener('error', () => {
      if (instance !== worker) return;
      busy = true;
      fail('Could not run the steps. Reload this page to try again.');
    });
    instance.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
      if (data.id !== id) return;
      watch();
      if (data.type === 'progress') handlers.progress(data.step);
      else if (data.type === 'part') handlers.part(data.text);
      else {
        busy = false;
        window.clearTimeout(watchdog);
        if (data.type === 'done') handlers.done(data);
        else fail(data.tooLong ? 'The result grew past 200 million characters. Change a step or use less text.' :
          'Could not finish these steps. Change a step or use less text.');
      }
    });
    return instance;
  }

  const send = (request: Request) => worker!.postMessage(request);

  return {
    async run(doc: Text, steps: Step[], lineBreak: string) {
      stop();
      const active = id;
      worker ??= start();
      busy = true;
      if (sent !== doc) {
        sent = undefined;
        for (let at = 0; !at || at < doc.length; at += chunk) {
          if (at) await pause();
          if (active !== id) return;
          send({ type: 'text', first: !at, text: doc.sliceString(at, at + chunk) });
        }
        sent = doc;
      }
      send({ type: 'run', id, steps, lineBreak, size: chunk });
      watch();
    },
    stop,
    // Ends the worker even when idle, so it lets go of its text.
    clear() {
      busy = true;
      stop();
    },
  };
}
