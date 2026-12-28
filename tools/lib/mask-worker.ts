import { Session, type Masked, type Restored } from './mask.ts';

export type Request =
  { type: 'mask'; text: string; off: string[]; phrases: string[] } |
  { type: 'restore'; text: string };
export type Reply =
  { type: 'mask'; result: Masked } |
  { type: 'restore'; result: Restored } |
  { type: 'failed'; request: Request['type'] };

const session = new Session();

self.addEventListener('message', ({ data }: MessageEvent<Request>) => {
  let reply: Reply;
  try {
    reply = data.type === 'mask'
      ? { type: 'mask', result: session.mask(data.text, data.off, data.phrases) }
      : { type: 'restore', result: session.restore(data.text) };
  } catch {
    reply = { type: 'failed', request: data.type };
  }
  self.postMessage(reply);
});
