import { measure, run, TooLong } from './text-steps.ts';
import type { Reply, Request } from './text-client.ts';

let parts: string[] = [];

const reply = (message: Reply) => self.postMessage(message);

self.addEventListener('message', ({ data }: MessageEvent<Request>) => {
  if (data.type === 'text') {
    if (data.first) parts = [];
    parts.push(data.text);
    return;
  }
  const { id, steps, lineBreak, size } = data;
  let reported = 0;
  const progress = (step: number) => {
    const now = performance.now();
    if (now - reported < 250) return;
    reported = now;
    reply({ type: 'progress', id, step });
  };
  try {
    parts = [parts.join('')];
    const before = measure(parts[0]);
    const { text, effects } = run(parts[0], steps, progress);
    for (let at = 0; at < text.length; at += size) reply({ type: 'part', id, text: text.slice(at, at + size) });
    const blob = new Blob([lineBreak === '\n' ? text : text.replaceAll('\n', lineBreak)], { type: 'text/plain' });
    reply({ type: 'done', id, before, after: measure(text), effects, blob });
  } catch (error) {
    // A string that outgrows the browser's own limit is a RangeError.
    reply({ type: 'failed', id, tooLong: error instanceof TooLong || error instanceof RangeError });
  }
});
