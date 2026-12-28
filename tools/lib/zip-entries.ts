import { decode, uint } from './exif.ts';

type Entry = { path: string; method: number; packed: number; at: number; locked: boolean };
export type Part = { bytes: Uint8Array; whole: boolean };

const load = async (blob: Blob, start: number, end: number) => new Uint8Array(await blob.slice(start, end).arrayBuffer());
const le = (bytes: Uint8Array, at: number, size: number) => uint(bytes, at, size, true);

// Unpacks no more than `limit` bytes, whatever the sizes in the file claim.
export async function inflate(data: Blob, limit: number, format: CompressionFormat = 'deflate-raw'): Promise<Part> {
  const reader = data.stream().pipeThrough(new DecompressionStream(format)).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  let whole = false;
  try {
    while (size < limit) {
      const { done, value } = await reader.read();
      if (done) { whole = true; break; }
      parts.push(value.subarray(0, limit - size));
      size += parts.at(-1)!.length;
    }
    if (!whole) void reader.cancel().catch(() => {});
  } catch {} // Damaged data. Keep what came before the damage.
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return { bytes, whole };
}

// Lists a ZIP from its directory at the end, then reads single entries from the
// file as asked. Sizes and paths come from the file and cannot be trusted.
export async function openZip(file: Blob) {
  const from = Math.max(0, file.size - 65_557);
  const tail = await load(file, from, file.size);
  let end = tail.length - 22;
  while (end >= 0 && le(tail, end, 4) !== 0x06054b50) end--;
  if (end < 0) return null;
  let [size, start] = [le(tail, end + 12, 4), le(tail, end + 16, 4)];
  let last = from + end;
  if (start === 0xffffffff || size === 0xffffffff) {
    const link = le(tail, end - 20, 4) === 0x07064b50 ? le(tail, end - 12, 8) : -1;
    const big = await load(file, Math.max(link, 0), link + 56);
    if (link < 0 || le(big, 0, 4) !== 0x06064b50) return null;
    [size, start, last] = [le(big, 40, 8), le(big, 48, 8), link];
  }
  // Something may sit before the archive, which moves every position by the same amount.
  const shift = Math.max(0, last - size - start);
  const limit = 32 * 2 ** 20;
  const directory = await load(file, start + shift, start + shift + Math.min(size, limit));
  const entries: Entry[] = [];
  let at = 0;
  for (; at + 46 <= directory.length && le(directory, at, 4) === 0x02014b50;) {
    const [name, extra, comment] = [28, 30, 32].map(offset => le(directory, at + offset, 2));
    const entry = {
      path: decode(directory.subarray(at + 46, at + 46 + name)),
      method: le(directory, at + 10, 2),
      packed: le(directory, at + 20, 4),
      at: le(directory, at + 42, 4),
      locked: (le(directory, at + 8, 2) & 1) === 1,
    };
    const unpacked = le(directory, at + 24, 4);
    const stop = at + 46 + name + extra;
    for (let more = stop - extra; more + 4 <= stop; more += 4 + le(directory, more + 2, 2)) {
      if (le(directory, more, 2) !== 1) continue;
      let field = more + 4 + (unpacked === 0xffffffff ? 8 : 0);
      if (entry.packed === 0xffffffff) { entry.packed = le(directory, field, 8); field += 8; }
      if (entry.at === 0xffffffff) entry.at = le(directory, field, 8);
      break;
    }
    entries.push(entry);
    at = stop + comment;
  }

  let room = 128 * 2 ** 20;
  async function read(entry: Entry, limit = 32 * 2 ** 20): Promise<Part> {
    const none = { bytes: new Uint8Array(), whole: false };
    const begin = entry.at + shift;
    const header = await load(file, begin, begin + 30);
    if (le(header, 0, 4) !== 0x04034b50 || entry.locked || ![0, 8].includes(entry.method)) return none;
    const data = begin + 30 + le(header, 26, 2) + le(header, 28, 2);
    const most = Math.min(limit, room);
    const packed = file.slice(data, data + entry.packed);
    const part = entry.method ? await inflate(packed, most) :
      { bytes: await load(packed, 0, most), whole: packed.size === entry.packed && packed.size <= most };
    room -= part.bytes.length;
    return part;
  }
  return { entries, whole: directory.length === size && at === size, read };
}
export type Zip = NonNullable<Awaited<ReturnType<typeof openZip>>>;
