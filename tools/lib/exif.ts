// Reads the few Exif fields people care about from an untrusted picture.
// Reads past the end give 0, so damaged offsets lose a field instead of throwing.
export type Exif = {
  latitude?: number;
  longitude?: number;
  taken?: string; // as written, such as "2026:11:14 08:12:33+01:00"
  modified?: string;
  make?: string;
  model?: string;
  lens?: string;
  serial?: string;
  software?: string;
  artist?: string;
  owner?: string;
  copyright?: string;
  description?: string;
  orientation?: number; // 1 to 8
  raw: Uint8Array; // the TIFF block, without the "Exif\0\0" that some formats put first
};

export function ascii(bytes: Uint8Array, start: number, length: number) {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

// Big-endian unless `little` is set. Sizes over 32 bits lose no precision that matters here.
export function uint(bytes: Uint8Array, at: number, size: number, little = false) {
  let value = 0;
  for (let i = 0; i < size; i++) value = value * 256 + (bytes[at + (little ? size - 1 - i : i)] ?? 0);
  return value;
}

export function* boxes(bytes: Uint8Array, at = 0, end = bytes.length): Generator<[type: string, start: number, end: number]> {
  while (at + 8 <= end) {
    let header = 8;
    let size = uint(bytes, at, 4);
    if (size === 1) [header, size] = [16, uint(bytes, at + 8, 8)];
    else if (size === 0) size = end - at;
    if (size < header) return;
    yield [ascii(bytes, at + 4, 4), at + header, Math.min(at + size, end)];
    at += size;
  }
}

// HEIC and AVIF keep metadata as numbered items. This finds the ones that hold Exif and XMP.
function* items(bytes: Uint8Array): Generator<[string, Uint8Array]> {
  const meta = [...boxes(bytes)].find(([type]) => type === 'meta');
  if (!meta) return;
  const parts = new Map([...boxes(bytes, meta[1] + 4, meta[2])].map(([type, ...range]) => [type, range]));
  const info = parts.get('iinf');
  const places = parts.get('iloc');
  if (!info || !places) return;
  const types = new Map<number, string>();
  for (const [type, at] of boxes(bytes, info[0] + (bytes[info[0]] ? 8 : 6), info[1])) {
    const wide = bytes[at] === 3 ? 2 : 0;
    if (type === 'infe' && bytes[at] >= 2) types.set(uint(bytes, at + 4, 2 + wide), ascii(bytes, at + 8 + wide, 4));
  }
  let [at, end] = places;
  const version = bytes[at];
  const read = (size: number) => uint(bytes, (at += size) - size, size);
  at += 4;
  const sizes = read(2);
  const [offsetSize, lengthSize, baseSize] = [sizes >> 12, sizes >> 8 & 15, sizes >> 4 & 15];
  const indexSize = version ? sizes & 15 : 0;
  const idSize = version === 2 ? 4 : 2;
  // Extents can repeat the same bytes, so they only join up to the size of the file.
  let room = bytes.length;
  for (let left = read(idSize); left > 0 && at < end; left--) {
    const type = types.get(read(idSize));
    const inside = version > 0 && (read(2) & 15) === 1;
    at += 2;
    const base = read(baseSize) + (inside ? parts.get('idat')?.[0] ?? Infinity : 0);
    const found: Uint8Array[] = [];
    let extents = read(2);
    if (!indexSize && !offsetSize && !lengthSize) extents = Math.min(extents, 1);
    for (; extents > 0 && at < end; extents--) {
      at += indexSize;
      const start = base + read(offsetSize);
      const length = read(lengthSize) || Infinity;
      if (type === 'Exif' || type === 'mime') found.push(bytes.subarray(start, start + length));
    }
    if (type && found.length === 1) yield [type, found[0]];
    if (!type || found.length < 2) continue;
    const joined = new Uint8Array(Math.min(room, found.reduce((sum, part) => sum + part.length, 0)));
    let filled = 0;
    for (const part of found) {
      joined.set(part.subarray(0, joined.length - filled), filled);
      filled = Math.min(filled + part.length, joined.length);
    }
    room -= joined.length;
    yield [type, joined];
  }
}

// The named parts of a picture file, up to the first damaged one. JPEG markers are
// named by number, as in "e1". HEIC and AVIF give only their Exif and "mime" items.
export function* chunks(bytes: Uint8Array): Generator<[name: string, data: Uint8Array]> {
  if (uint(bytes, 0, 3) === 0xffd8ff) {
    for (let at = 2; bytes[at] === 0xff;) {
      const marker = bytes[at + 1];
      if (marker === 0xff) { at++; continue; }
      if (marker === 1 || marker >= 0xd0 && marker <= 0xd7) { at += 2; continue; }
      const size = uint(bytes, at + 2, 2);
      if (marker === undefined || marker === 0xd9 || size < 2) return;
      yield [marker.toString(16), bytes.subarray(at + 4, at + 2 + size)];
      if (marker === 0xda) return;
      at += 2 + size;
    }
  } else if (ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') {
    for (let at = 8; at + 8 <= bytes.length;) {
      const size = uint(bytes, at, 4);
      yield [ascii(bytes, at + 4, 4), bytes.subarray(at + 8, at + 8 + size)];
      at += 12 + size;
    }
  } else if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    for (let at = 12; at + 8 <= bytes.length;) {
      const size = uint(bytes, at + 4, 4, true);
      yield [ascii(bytes, at, 4), bytes.subarray(at + 8, at + 8 + size)];
      at += 8 + size + size % 2;
    }
  } else if (ascii(bytes, 4, 4) === 'ftyp') {
    yield* items(bytes);
  }
}

// UTF-8 when it is valid. Older cameras and editors wrote Latin-1.
export function decode(bytes: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const isTiff = (bytes: Uint8Array) => ['II*\0', 'MM\0*'].includes(ascii(bytes, 0, 4));
const longest = 4096;

function parse(raw: Uint8Array): Exif {
  const little = raw[0] === 0x49;
  const read = (at: number, size: number) => uint(raw, at, size, little);

  // Only the first directory's own links are followed, so directories cannot loop.
  function directory(at: number) {
    const entries = new Map<number, { type: number; count: number; at: number }>();
    if (at < 8 || at >= raw.length) return entries;
    const last = Math.min(read(at, 2), Math.floor((raw.length - at - 2) / 12));
    for (let i = 0; i < last; i++) {
      const entry = at + 2 + i * 12;
      const type = read(entry + 2, 2);
      const count = read(entry + 4, 4);
      const size = ([0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4][type] ?? 0) * count;
      const place = size > 4 ? read(entry + 8, 4) : entry + 8;
      const tag = read(entry, 2);
      if (size && place + size <= raw.length && !entries.has(tag)) entries.set(tag, { type, count, at: place });
    }
    return entries;
  }
  type Directory = ReturnType<typeof directory>;

  function text(from: Directory, tag: number) {
    const entry = from.get(tag);
    if (entry?.type !== 2) return;
    const bytes = raw.subarray(entry.at, entry.at + Math.min(entry.count, longest));
    const end = bytes.indexOf(0);
    return decode(end < 0 ? bytes : bytes.subarray(0, end)).trim() || undefined;
  }
  function whole(from: Directory, tag: number) {
    const entry = from.get(tag);
    return entry && (entry.type === 3 ? read(entry.at, 2) : [4, 13].includes(entry.type) ? read(entry.at, 4) : undefined);
  }
  function date(from: Directory, tag: number, offsets: Directory, offsetTag: number) {
    const value = text(from, tag);
    // Cameras without a clock write blanks or zeros.
    return value && /[1-9]/.test(value) ? value + (text(offsets, offsetTag) ?? '') : undefined;
  }
  function degrees(from: Directory, tag: number, limit: number, negative: string) {
    const entry = from.get(tag);
    if (!entry || entry.type !== 5 && entry.type !== 10) return;
    let sum = 0;
    for (let i = 0; i < Math.min(entry.count, 3); i++) {
      const [top, bottom] = [0, 4].map(part => {
        const value = read(entry.at + i * 8 + part, 4);
        return entry.type === 10 ? value | 0 : value;
      });
      // Some cameras write 0/0 for the parts they leave out, and for all parts without a fix.
      if (i && !top && !bottom) continue;
      if (!bottom) return;
      sum += top / bottom / 60 ** i;
    }
    if (Math.abs(sum) > limit) return;
    return text(from, tag - 1)?.toUpperCase().startsWith(negative) ? -Math.abs(sum) : sum;
  }

  const main = directory(read(4, 4));
  const photo = directory(whole(main, 0x8769) ?? 0);
  const gps = directory(whole(main, 0x8825) ?? 0);
  const latitude = degrees(gps, 2, 90, 'S');
  const longitude = degrees(gps, 4, 180, 'W');
  const orientation = whole(main, 0x112) ?? 0;
  const found = {
    ...(latitude !== undefined && longitude !== undefined && { latitude, longitude }),
    taken: date(photo, 0x9003, photo, 0x9011) ?? date(photo, 0x9004, photo, 0x9012),
    modified: date(main, 0x132, photo, 0x9010),
    make: text(main, 0x10f),
    model: text(main, 0x110),
    lens: text(photo, 0xa434),
    serial: text(photo, 0xa431) ?? text(main, 0xc62f),
    software: text(main, 0x131),
    artist: text(main, 0x13b),
    owner: text(photo, 0xa430),
    copyright: text(main, 0x8298),
    description: text(main, 0x10e),
    orientation: orientation >= 1 && orientation <= 8 ? orientation : undefined,
  };
  return { ...Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined)), raw: raw.slice() };
}

// Accepts JPEG, PNG, WebP, HEIC, AVIF, or a TIFF block on its own such as `raw`.
export function readExif(bytes: Uint8Array): Exif | null {
  if (isTiff(bytes)) return parse(bytes);
  for (let [name, data] of chunks(bytes)) {
    if (!['e1', 'eXIf', 'EXIF', 'Exif'].includes(name)) continue;
    if (name === 'Exif') data = data.subarray(4 + uint(data, 0, 4));
    if (ascii(data, 0, 5) === 'Exif\0') data = data.subarray(6);
    if (isTiff(data)) return parse(data);
  }
  return null;
}
