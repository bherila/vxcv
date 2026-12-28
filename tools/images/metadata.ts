import { ascii, boxes, chunks, uint } from '../lib/exif.ts';

export type Format = 'jpg' | 'webp' | 'png' | 'avif';
export const formats: Record<Format, { name: string; type: string }> = {
  jpg: { name: 'JPEG', type: 'image/jpeg' },
  webp: { name: 'WebP', type: 'image/webp' },
  png: { name: 'PNG', type: 'image/png' },
  avif: { name: 'AVIF', type: 'image/avif' },
};

function brands(bytes: Uint8Array) {
  const first = boxes(bytes).next().value;
  if (first?.[0] !== 'ftyp') return [];
  const found = [];
  // The four bytes after the main brand are a version number.
  for (let at = first[1]; at + 4 <= first[2]; at += at === first[1] ? 8 : 4) found.push(ascii(bytes, at, 4));
  return found;
}

// Looks at the content, because names and types from other apps are often wrong.
export function kind(bytes: Uint8Array): Format | 'gif' | 'heic' | undefined {
  if (uint(bytes, 0, 3) === 0xffd8ff) return 'jpg';
  if (ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  if (/^GIF8[79]a/.test(ascii(bytes, 0, 6))) return 'gif';
  const found = brands(bytes);
  if (found.some(brand => ['avif', 'avis'].includes(brand))) return 'avif';
  if (found.some(brand => /^(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(brand))) return 'heic';
}

function gifFrames(bytes: Uint8Array) {
  const palette = (flags: number) => flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0;
  let frames = 0;
  let at = 13 + palette(bytes[10]);
  while (at < bytes.length && frames < 2) {
    if (bytes[at] === 0x21) at += 2;
    else if (bytes[at] === 0x2c) {
      frames++;
      at += 11 + palette(bytes[at + 9]);
    } else break;
    while (bytes[at]) at += bytes[at] + 1;
    at++;
  }
  return frames;
}

export function animated(bytes: Uint8Array) {
  const type = kind(bytes);
  if (type === 'gif') return gifFrames(bytes) > 1;
  if (type === 'webp') return [...chunks(bytes)].filter(([name]) => name === 'ANMF').length > 1;
  if (type === 'png') return [...chunks(bytes)].some(([name, data]) => name === 'acTL' && uint(data, 0, 4) > 1);
  return brands(bytes).some(brand => ['avis', 'msf1', 'hevc', 'hevx'].includes(brand));
}

// Anything beyond the picture itself, such as Exif, captions, comments and edit history.
export function detailed(bytes: Uint8Array) {
  const names = ['e1', 'ed', 'fe', 'eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME', 'EXIF', 'XMP ', 'Exif', 'mime'];
  return [...chunks(bytes)].some(([name]) => names.includes(name));
}

// The picture without its Exif blocks, so that no browser turns it a second time.
export function withoutExif(bytes: Uint8Array): Uint8Array[] {
  const parts = [];
  let from = 0;
  for (const [name, data] of chunks(bytes)) {
    if (name !== 'e1' || ascii(data, 0, 5) !== 'Exif\0') continue;
    const start = data.byteOffset - bytes.byteOffset;
    parts.push(bytes.subarray(from, start - 4));
    from = start + data.length;
  }
  return [...parts, bytes.subarray(from)];
}

// Fits an Exif block to its new picture: upright, with the new size, and without the
// small preview, which would still show whatever a crop removed. Camera makers can
// store more previews in their own section, so a crop drops that too.
export function refit(raw: Uint8Array, width: number, height: number, cropped = false) {
  const out = raw.slice();
  const little = out[0] === 0x49;
  const read = (at: number, size: number) => uint(out, at, size, little);
  const write = (at: number, size: number, value: number) => {
    for (let i = 0; i < size; i++) out[at + (little ? i : size - 1 - i)] = value / 256 ** i;
  };
  function directory(at: number) {
    const entries = new Map<number, number>();
    if (at < 8 || at + 2 > out.length) return { entries, end: 0 };
    const count = read(at, 2);
    for (let i = 0; i < count && at + 14 + i * 12 <= out.length; i++) entries.set(read(at + 2 + i * 12, 2), at + 2 + i * 12);
    return { entries, end: at + 2 + count * 12 };
  }
  const set = (entries: Map<number, number>, tag: number, value: number) => {
    const at = entries.get(tag);
    if (at === undefined) return;
    write(at + 2, 2, 4);
    write(at + 4, 4, 1);
    write(at + 8, 4, value);
  };
  const main = directory(read(4, 4));
  const photo = main.entries.get(0x8769);
  const orientation = main.entries.get(0x112);
  if (orientation !== undefined) {
    write(orientation + 2, 2, 3);
    write(orientation + 4, 4, 1);
    write(orientation + 8, 4, 0);
    write(orientation + 8, 2, 1);
  }
  set(main.entries, 0x100, width);
  set(main.entries, 0x101, height);
  if (photo !== undefined) {
    const { entries } = directory(read(photo + 8, 4));
    set(entries, 0xa002, width);
    set(entries, 0xa003, height);
    const maker = entries.get(0x927c);
    if (cropped && maker !== undefined && read(maker + 4, 4) > 4) out.fill(0, read(maker + 8, 4), read(maker + 8, 4) + read(maker + 4, 4));
  }
  const next = main.end && main.end + 4 <= out.length ? read(main.end, 4) : 0;
  if (next) {
    const { entries } = directory(next);
    const value = (tag: number) => {
      const at = entries.get(tag);
      return at === undefined ? 0 : read(at + 8, read(at + 2, 2) === 3 ? 2 : 4);
    };
    for (const [start, length] of [[0x201, 0x202], [0x111, 0x117]].map(pair => pair.map(value))) {
      if (start >= 8 && length) out.fill(0, start, start + length);
    }
    write(main.end, 4, 0);
  }
  return out;
}

const join = (...parts: (Uint8Array | string)[]) => {
  const bytes = parts.map(part => typeof part === 'string' ? Uint8Array.from(part, char => char.charCodeAt(0)) : part);
  const out = new Uint8Array(bytes.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of bytes) { out.set(part, at); at += part.length; }
  return out;
};
const number = (value: number, size: number, little = false) => {
  const bytes = Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** i) & 255);
  return new Uint8Array(little ? bytes : bytes.reverse());
};

let table: Uint32Array | undefined;
function crc(bytes: Uint8Array) {
  table ??= Uint32Array.from({ length: 256 }, (_, i) => {
    for (let bit = 0; bit < 8; bit++) i = i & 1 ? 0xedb88320 ^ (i >>> 1) : i >>> 1;
    return i;
  });
  let sum = -1;
  for (const byte of bytes) sum = table[(sum ^ byte) & 255] ^ (sum >>> 8);
  return ~sum >>> 0;
}

// Adds Exif to a picture that one of our encoders just made. Gives null when it cannot hold it.
export function withExif(format: Format, bytes: Uint8Array, raw: Uint8Array, width: number, height: number) {
  if (format === 'jpg' && raw.length <= 65527) {
    return join('\xff\xd8\xff\xe1', number(raw.length + 8, 2), 'Exif\0\0', raw, bytes.subarray(2));
  }
  if (format === 'png') {
    const chunk = join('eXIf', raw);
    return join(bytes.subarray(0, 33), number(raw.length, 4), chunk, number(crc(chunk), 4), bytes.subarray(33));
  }
  if (format === 'webp') {
    // Only the extended layout has room for metadata.
    const extended = ascii(bytes, 12, 4) === 'VP8X';
    const flags = (extended ? bytes[20] : 0) | 8;
    const body = join('WEBPVP8X', number(10, 4, true), number(flags, 4, true), number(width - 1, 3, true), number(height - 1, 3, true),
      bytes.subarray(extended ? 30 : 12), 'EXIF', number(raw.length, 4, true), raw, raw.length % 2 ? '\0' : '');
    return join('RIFF', number(body.length, 4, true), body);
  }
  return null;
}
