// Builds tiny synthetic picture files that hold metadata.
const bytes = text => new TextEncoder().encode(text);
const join = (...parts) => new Uint8Array(Buffer.concat(parts.map(part => Buffer.from(part, 'latin1'))));
const number = (value, size, little = false) => {
  const out = Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** i) % 256);
  return new Uint8Array(little ? out : out.reverse());
};

// Tags map to text, bytes, or [type, values]. Rationals are [top, bottom] pairs.
export function exif({ main = {}, photo, gps }, little = true) {
  const n = (value, size) => number(value < 0 ? value + 2 ** (size * 8) : value, size, little);
  const field = value => {
    if (typeof value === 'string') value = bytes(value + '\0');
    if (value instanceof Uint8Array) return [2, value.length, value];
    const [type, values] = value;
    return [type, values.length, join(...values.flat().map(item => n(item, type === 3 ? 2 : 4)))];
  };
  const size = tags => 6 + Object.keys(tags).length * 12 +
    Object.values(tags).reduce((sum, value) => sum + (field(value)[2].length > 4 ? field(value)[2].length : 0), 0);
  const directory = (tags, at) => {
    const entries = [];
    const data = [];
    let next = at + 6 + Object.keys(tags).length * 12;
    for (const [tag, value] of Object.entries(tags)) {
      const [type, count, content] = field(value);
      const inline = content.length <= 4;
      entries.push(n(+tag, 2), n(type, 2), n(count, 4), inline ? join(content, new Uint8Array(4 - content.length)) : n(next, 4));
      if (!inline) {
        data.push(content);
        next += content.length;
      }
    }
    return join(n(Object.keys(tags).length, 2), ...entries, n(0, 4), ...data);
  };
  const tags = { ...main, ...photo && { 0x8769: [4, [0]] }, ...gps && { 0x8825: [13, [0]] } };
  const after = 8 + size(tags);
  if (photo) tags[0x8769] = [4, [after]];
  if (gps) tags[0x8825] = [13, [after + (photo ? size(photo) : 0)]];
  return join(little ? 'II' : 'MM', n(42, 2), n(8, 4), directory(tags, 8), photo ? directory(photo, after) : '',
    gps ? directory(gps, tags[0x8825][1][0]) : '');
}

const segment = (marker, data) => join([0xff, marker], number(data.length + 2, 2), data);
export function jpeg({ exif, xmp, iptc, width = 40, height = 30 } = {}) {
  return join([0xff, 0xd8], exif ? segment(0xe1, join('Exif\0\0', exif)) : '',
    xmp ? segment(0xe1, join('http://ns.adobe.com/xap/1.0/\0', bytes(xmp))) : '',
    iptc ? segment(0xed, join('Photoshop 3.0\0', '8BIM', [4, 4, 0, 0], number(iptc.length, 4), iptc)) : '',
    segment(0xc0, join([8], number(height, 2), number(width, 2), [1, 1, 17, 0])), segment(0xda, new Uint8Array(4)), [0, 0xff, 0xd9]);
}

const chunk = (name, data) => join(number(data.length, 4), name, data, [0, 0, 0, 0]);
export function png({ exif, xmp, text, width = 40, height = 30 } = {}) {
  return join('\x89PNG\r\n\x1a\n', chunk('IHDR', join(number(width, 4), number(height, 4), [8, 2, 0, 0, 0])),
    chunk('IDAT', new Uint8Array(3)), exif ? chunk('eXIf', exif) : '',
    xmp ? chunk('iTXt', join('XML:com.adobe.xmp\0\0\0\0\0', bytes(xmp))) : '', text ? chunk('tEXt', join(text)) : '', chunk('IEND', bytes('')));
}

export function webp({ exif, xmp, width = 40, height = 30 } = {}) {
  const part = (name, data) => join(name, number(data.length, 4, true), data, new Uint8Array(data.length % 2));
  const body = join('WEBP', part('VP8X', join([12, 0, 0, 0], number(width - 1, 3, true), number(height - 1, 3, true))),
    part('VP8L', new Uint8Array(3)), exif ? part('EXIF', exif) : '', xmp ? part('XMP ', bytes(xmp)) : '');
  return join('RIFF', number(body.length, 4, true), body);
}

const box = (type, ...parts) => { const body = join(...parts); return join(number(body.length + 8, 4), type, body); };
export function avif({ exif, xmp, brand = 'avif', version = 0, inside = false, split = false, emptyItems = 0, width = 40, height = 30 } = {}) {
  const items = [exif && ['Exif', join([0, 0, 0, 6], 'Exif\0\0', exif)], xmp && ['mime', bytes(xmp)]].filter(Boolean);
  const id = version === 2 ? 4 : 2;
  const brands = box('ftyp', brand, [0, 0, 0, 0], 'mif1');
  const info = box('iinf', [0, 0, 0, 0], number(items.length, 2),
    ...items.map(([type], i) => box('infe', [2, 0, 0, 0], number(i + 1, 2), [0, 0], type, type === 'mime' ? '\0application/rdf+xml\0' : '\0')));
  const size = box('iprp', box('ipco', box('ispe', [0, 0, 0, 0], number(width, 4), number(height, 4))));
  const data = items.map(([, content]) => content);
  const build = start => {
    let at = start;
    const places = items.map(([, content], i) => {
      const extents = split ? [[at, 9], [at + 9, content.length - 9]] : [[at, content.length]];
      at += content.length;
      return join(number(i + 1, id), version ? number(inside ? 1 : 0, 2) : '', [0, 0], number(extents.length, 2),
        ...extents.flatMap(([from, length]) => [number(from, 4), number(length, 4)]));
    });
    const empty = Uint8Array.from({ length: emptyItems * 10 }, (_, i) => [0, 0, 0, 1, 0, 0, 0, 0, 255, 255][i % 10]);
    return box('meta', [0, 0, 0, 0], info, box('iloc', [version, 0, 0, 0, emptyItems ? 0 : 0x44, 0],
      number(items.length + emptyItems, id), ...places, empty), size, inside ? box('idat', ...data) : '');
  };
  return inside ? join(brands, build(0)) : join(brands, build(brands.length + build(0).length + 8), box('mdat', ...data));
}
