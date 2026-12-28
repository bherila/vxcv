import { Text } from '@codemirror/state';

// Long text crosses between the page, its worker and the editors in pieces, so no single
// piece holds up the page.
export const chunk = 2_000_000;

export const pause = () => new Promise(resolve => setTimeout(resolve));

export const append = (doc: Text, text: string) => doc.append(Text.of(text.split(/\r\n?|\n/)));

export async function toDoc(text: string) {
  let doc = Text.empty;
  for (let at = 0, end; at < text.length; at = end) {
    if (at) await pause();
    end = at + chunk;
    if (text.slice(end - 1, end + 1) === '\r\n') end++;
    doc = append(doc, text.slice(at, end));
  }
  return doc;
}

// A file keeps the kind of line break it starts with.
export const lineBreak = (text: string) => /\r\n?|\n/.exec(text)?.[0] ?? '\n';

export function decode(bytes: Uint8Array) {
  const [a, b] = bytes;
  const encoding = a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}
