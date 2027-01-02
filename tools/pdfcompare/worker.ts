import { compareWords, type Comparison, type Tokens } from './changes.ts';

export type Request = { a: Tokens; b: Tokens };
export type Reply = Comparison | null;

self.addEventListener('message', ({ data }: MessageEvent<Request>) => {
  let reply: Reply = null;
  try {
    reply = compareWords(data.a, data.b);
  } catch {
    // The page explains that the comparison failed.
  }
  self.postMessage(reply);
});
