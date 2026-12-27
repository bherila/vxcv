import { countText } from './token-count.ts';

self.addEventListener('message', async (event: MessageEvent<{ id: number; text: string; encoding: string }>) => {
  const { id, text, encoding } = event.data;
  try {
    self.postMessage({ id, count: await countText(text, encoding) });
  } catch {
    self.postMessage({ id, count: null });
  }
});
