import { md5, sha1 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

const hashes = { 'SHA-256': sha256, 'SHA-1': sha1, 'MD5': md5 };
export type Sum = keyof typeof hashes;
export const sums = Object.keys(hashes) as Sum[];

// Reads a file of any size 4 MB at a time.
export async function checksum(file: Blob, sum: Sum, progress: (share: number) => void = () => {}, step = 4 * 2 ** 20) {
  const hash = hashes[sum].create();
  for (let at = 0; at < file.size; at += step) {
    hash.update(new Uint8Array(await file.slice(at, at + step).arrayBuffer()));
    progress(Math.min(1, (at + step) / file.size));
  }
  return bytesToHex(hash.digest());
}

const lengths: Record<number, Sum> = { 64: 'SHA-256', 40: 'SHA-1', 32: 'MD5' };

// Finds the checksums in pasted text: bare, spaced out, with a prefix such as
// "sha256:", or the lines that sha256sum and shasum --tag print.
export function parseChecksums(text: string): string[] {
  const found = text.split(/[\r\n]+/).flatMap(line => {
    const [, tagged] = /^\s*[\w/-]+ ?\(.*\) ?= ?([0-9a-f]+)\s*$/i.exec(line) ?? [];
    // A file name after the checksum can look like a checksum too, so the first one counts.
    const [first] = tagged ? [tagged] : /(?<![0-9a-z])(?:[0-9a-f]{64}|[0-9a-f]{40}|[0-9a-f]{32})(?![0-9a-z])/i.exec(line) ?? [];
    return first && lengths[first.length] ? [first.toLowerCase()] : [];
  });
  if (found.length) return found;
  const joined = text.replace(/^\s*(?:sha-?256|sha-?1|md5)\b\s*[:=]?/i, '').replace(/[\s:-]/g, '').toLowerCase();
  return /^[0-9a-f]+$/.test(joined) && lengths[joined.length] ? [joined] : [];
}

export type Comparison = { message: string; tone: '' | 'good' | 'bad' };
// `known` holds the checksums calculated so far.
export function compareChecksum(text: string, known: Partial<Record<Sum, string>>): Comparison {
  if (!text.trim()) return { message: '', tone: '' };
  const wanted = parseChecksums(text);
  if (!wanted.length) return { message: 'That doesn’t look like a SHA-256, SHA-1 or MD5 checksum.', tone: 'bad' };
  const match = sums.find(sum => known[sum] && wanted.includes(known[sum]));
  if (match === 'SHA-256') return { message: 'Match. This is the file that SHA-256 describes.', tone: 'good' };
  if (match) return { message: 'Match. This is the file that ' + match + ' describes. ' + match + ' catches damage, but a file can be forged to pass it, so use SHA-256 if you were given one.', tone: 'good' };
  if (wanted.some(value => !known[lengths[value.length]])) return { message: 'Waiting for the checksum.', tone: '' };
  return { message: 'No match. This is a different file' + (wanted.length > 1 ? ' from the ones listed.' : ' from the one that ' + lengths[wanted[0].length] + ' describes.'), tone: 'bad' };
}
