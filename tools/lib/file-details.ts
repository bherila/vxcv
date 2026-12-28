import type { PDFDict as Dict } from '@cantoo/pdf-lib';
import { ascii, boxes, chunks, decode, readExif, uint } from './exif.ts';
import { compareName, extension, identify, kinds } from './file-types.ts';
import type { Verdict } from './file-types.ts';
import { inflate, openZip } from './zip-entries.ts';
import type { Zip } from './zip-entries.ts';

export type Row = [name: string, value: string];
export type Report = Verdict & {
  id: string;
  type: string;
  found: Row[]; // what the file reveals
  more: Row[]; // plain facts
  checked: string; // how far the search for private details went
};

const megabyte = 2 ** 20;
export const limits = { picture: 128 * megabyte, pdf: 200 * megabyte };

// Rows with several values, in the order they were first added.
class Rows {
  private rows = new Map<string, Map<string, string>>();
  add(name: string, ...values: (string | undefined)[]) {
    for (const value of values) {
      const text = value?.replace(/[\0-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
      if (!text) continue;
      const row = this.rows.get(name) ?? new Map<string, string>();
      const short = text.length > 500 ? text.slice(0, 500) + '…' : text;
      if (row.size < 50) row.set(short.toLowerCase(), short);
      this.rows.set(name, row);
    }
  }
  has(name: string) { return this.rows.has(name); }
  list(): Row[] { return [...this.rows].map(([name, values]) => [name, [...values.values()].join('; ')]); }
}

const plural = (count: number, one: string) => count.toLocaleString() + ' ' + one + (count === 1 ? '' : 's');

// Shows a date from Exif, XMP, PDF or Office with the clock time it was written in.
export function when(text = '') {
  const [, year, month, day, hour, minute, zone] =
    /^\s*(?:D:)?(\d{4})[:-]?(\d\d)[:-]?(\d\d)(?:[T\s]?(\d\d):?(\d\d)(?::?\d\d(?:[.,]\d+)?)?)?\s*(Z|[+-]\d\d(?:[:']?\d\d)?)?/.exec(text) ?? [];
  if (!year || +month < 1 || +month > 12 || +day < 1 || +day > 31 || +(hour ?? 0) > 23 || +(minute ?? 0) > 59) return text;
  const shown = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', ...hour && { timeStyle: 'short' }, timeZone: 'UTC' })
    .format(new Date(Date.UTC(2000, 0)).setUTCFullYear(+year, +month - 1, +day) + (+(hour ?? 0) * 60 + +(minute ?? 0)) * 60_000);
  const offset = zone && zone !== 'Z' ? zone.slice(0, 3) + ':' + (zone.slice(3).replace(/\D/g, '') || '00') : '';
  return shown + (hour && zone ? ' (UTC' + offset + ')' : '');
}

// XML is only ever searched as text. Nothing here is parsed into a page or resolved.
function xml(bytes: Uint8Array) {
  const [a, b] = bytes;
  const text = a === 0xff && b === 0xfe ? new TextDecoder('utf-16le').decode(bytes) :
    a === 0xfe && b === 0xff ? new TextDecoder('utf-16be').decode(bytes) : decode(bytes);
  const [first, ...rest] = text.split('<![CDATA[');
  return first + rest.map(part => {
    const end = part.indexOf(']]>');
    return end < 0 ? '' : part.slice(0, end).replaceAll('&', '&amp;').replaceAll('<', '&lt;') + part.slice(end + 3);
  }).join('');
}
const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (all, ten, sixteen, name) => {
  if (name) return entities[name.toLowerCase()];
  const code = ten ? +ten : parseInt(sixteen, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
// Names match under any namespace prefix, because writers choose their own.
const opening = (name: string, rest = '[^<>]*') => new RegExp('<((?:[\\w.-]+:)?(?:' + name + '))(?=[\\s/>])(' + rest + ')>', 'g');
function attribute(tag: string, name: string) {
  const [, one, two] = new RegExp('(?:^|\\s)(?:[\\w.-]+:)?' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(tag) ?? [];
  return one ?? two ? plain(one ?? two) : undefined;
}
const count = (text: string, name: string) => [...text.matchAll(opening(name))].length;

function values(text: string, name: string) {
  const found: string[] = [];
  const open = opening(name);
  for (let match; found.length < 200 && (match = open.exec(text));) {
    if (match[2].endsWith('/')) continue;
    const end = text.indexOf('</' + match[1], open.lastIndex);
    if (end < 0) break;
    found.push(...text.slice(open.lastIndex, end).split(/<[^<>]*>/).map(part => plain(part).trim()).filter(Boolean));
    open.lastIndex = end;
  }
  return found;
}
// Custom properties, as "name: value". Some converters add technical ones of their own.
function labelled(text: string, name: string) {
  return text.split(new RegExp('(?=<(?:[\\w.-]+:)?' + name + '\\s)')).slice(1).map(part => {
    const label = attribute(part.slice(0, part.indexOf('>')), 'name');
    const [value] = values(part, name);
    return value && !/^(AppVersion|PresentationFormat)$/.test(label ?? '') ? label + ': ' + value : undefined;
  });
}
// XMP writes a simple value as an element or as an attribute.
function property(text: string, name: string) {
  const inline = [...text.matchAll(new RegExp('\\s(?:[\\w.-]+:)?' + name + '\\s*=\\s*(?:"([^"<]*)"|\'([^\'<]*)\')', 'g'))];
  return [...values(text, name), ...inline.slice(0, 200).map(match => plain(match[1] ?? match[2]))];
}

const xmpRows: [label: string, ...names: string[]][] = [
  ['Place', 'Location', 'City', 'State', 'Country'], ['People', 'PersonDisplayName', 'PersonInImage'], ['Author', 'creator'],
  ['Contact', 'CiEmailWork', 'CiTelWork', 'CiUrlWork', 'CiAdrExtadr', 'CiAdrCity'], ['Copyright', 'rights'],
  ['Title', 'title'], ['Description', 'description', 'Instructions'], ['Keywords', 'subject'], ['Software', 'CreatorTool'],
  ['Credit', 'Credit', 'Source'], ['Notes', 'UserComment'],
];
function fromXmp(text: string, rows: Rows) {
  text = text.slice(0, 4 * megabyte);
  const degrees = (name: string) => {
    const [, whole, minutes, seconds = '0', side] = /^(\d+),(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?([NSEW])$/i.exec(property(text, name)[0] ?? '') ?? [];
    return side && (+whole + +minutes / 60 + +seconds / 3600) * (/[SW]/i.test(side) ? -1 : 1);
  };
  const [north, east] = [degrees('GPSLatitude'), degrees('GPSLongitude')];
  if (!rows.has('Where it was taken') && typeof north === 'number' && typeof east === 'number') rows.add('Where it was taken', place(north, east));
  if (!rows.has('When')) rows.add('When', when(property(text, 'DateTimeOriginal')[0] ?? property(text, 'DateCreated')[0]));
  if (!rows.has('Camera')) rows.add('Camera', [property(text, 'Make')[0], property(text, 'Model')[0], property(text, 'SerialNumber')[0]].filter(Boolean).join(' '));
  rows.add('People', ...values(text, 'mwg-rs:Name'), ...property(text, 'mwg-rs:Name'));
  for (const [label, ...names] of xmpRows) for (const name of names) rows.add(label, ...property(text, name));
}
const place = (latitude: number, longitude: number) => +latitude.toFixed(5) + ', ' + +longitude.toFixed(5);

const iptcRows: Record<number, string> = {
  5: 'Title', 25: 'Keywords', 80: 'Author', 90: 'Place', 92: 'Place', 95: 'Place', 101: 'Place', 105: 'Title', 110: 'Credit', 115: 'Credit',
  116: 'Copyright', 118: 'Contact', 120: 'Description', 122: 'Author',
};
function fromIptc(data: Uint8Array, rows: Rows) {
  if (ascii(data, 0, 14) !== 'Photoshop 3.0\0') return;
  for (let at = 14; at + 12 <= data.length && ascii(data, at, 4) === '8BIM';) {
    const start = at + 6 + (data[at + 6] + 2 & ~1);
    const size = uint(data, start, 4);
    const block = uint(data, at + 4, 2) === 0x404 ? data.subarray(start + 4, start + 4 + size) : new Uint8Array();
    for (let item = 0; block[item] === 0x1c;) {
      const length = uint(block, item + 3, 2);
      if (length > 0x7fff) break;
      if (block[item + 1] === 2) rows.add(iptcRows[block[item + 2]] ?? '', iptcRows[block[item + 2]] && decode(block.subarray(item + 5, item + 5 + length)));
      item += 5 + length;
    }
    at = start + 4 + size + size % 2;
  }
}

function profileName(profile: Uint8Array) {
  for (let i = 0; i < Math.min(uint(profile, 128, 4), 100); i++) {
    if (ascii(profile, 132 + i * 12, 4) !== 'desc') continue;
    const at = uint(profile, 136 + i * 12, 4);
    if (ascii(profile, at, 4) === 'desc') return decode(profile.subarray(at + 12, at + 12 + Math.min(uint(profile, at + 8, 4) - 1, 200)));
    const from = at + uint(profile, at + 24, 4);
    return new TextDecoder('utf-16be').decode(profile.subarray(from, from + Math.min(uint(profile, at + 20, 4), 400)));
  }
}

function dimensions(id: string, bytes: Uint8Array): number[] | undefined {
  const little = (at: number, size: number) => uint(bytes, at, size, true);
  if (id === 'gif') return [little(6, 2), little(8, 2)];
  if (id === 'bmp') return little(14, 4) === 12 ? [little(18, 2), little(20, 2)] : [little(18, 4), Math.abs(little(22, 4) | 0)];
  if (id === 'avif' || id === 'heic') {
    // The picture can be built from tiles, each with a size of its own.
    let range = [0, bytes.length];
    for (const name of ['meta', 'iprp', 'ipco']) {
      const next = [...boxes(bytes, range[0], range[1])].find(([type]) => type === name);
      if (!next) return;
      range = [next[1] + (name === 'meta' ? 4 : 0), next[2]];
    }
    return [...boxes(bytes, range[0], range[1])].filter(([type]) => type === 'ispe')
      .map(([, at]) => [uint(bytes, at + 4, 4), uint(bytes, at + 8, 4)]).sort((a, b) => b[0] * b[1] - a[0] * a[1])[0];
  }
  for (const [name, data] of chunks(bytes)) {
    if (/^c[0-35-79-bd-f]$/.test(name)) return [uint(data, 3, 2), uint(data, 1, 2)];
    if (name === 'IHDR') return [uint(data, 0, 4), uint(data, 4, 4)];
    if (name === 'VP8X') return [uint(data, 4, 3, true) + 1, uint(data, 7, 3, true) + 1];
    if (name === 'VP8 ') return [uint(data, 6, 2, true) & 0x3fff, uint(data, 8, 2, true) & 0x3fff];
    if (name === 'VP8L') return [(uint(data, 1, 4, true) & 0x3fff) + 1, (uint(data, 1, 4, true) >>> 14 & 0x3fff) + 1];
  }
}

async function picture(id: string, bytes: Uint8Array, rows: Rows, more: Rows) {
  const [width, height] = dimensions(id, bytes) ?? [];
  if (width && height) more.add('Size', width.toLocaleString() + ' × ' + height.toLocaleString() + ' px');
  const exif = readExif(bytes);
  if (exif) {
    const { make = '', model = '', serial } = exif;
    const camera = model.toLowerCase().startsWith(make.toLowerCase()) ? model : make + ' ' + model;
    if (exif.latitude !== undefined && exif.longitude !== undefined) rows.add('Where it was taken', place(exif.latitude, exif.longitude));
    rows.add('When', when(exif.taken));
    if (exif.modified !== exif.taken?.slice(0, exif.modified?.length)) rows.add('Last changed', when(exif.modified));
    rows.add('Camera', [camera.trim(), serial && 'serial ' + serial].filter(Boolean).join(', '));
    rows.add('Lens', exif.lens);
    rows.add('Owner', exif.owner);
    rows.add('Author', exif.artist);
    rows.add('Copyright', exif.copyright);
    rows.add('Description', exif.description);
    rows.add('Software', exif.software);
  }
  let whole = true;
  let last = '';
  for (const [name, data] of chunks(bytes)) {
    last = name;
    const prefix = 'http://ns.adobe.com/xap/1.0/\0';
    const zero = data.subarray(0, 100).indexOf(0);
    if (name === 'e1' && ascii(data, 0, prefix.length) === prefix) fromXmp(xml(data.subarray(prefix.length)), rows);
    else if (name === 'XMP ' || name === 'mime') fromXmp(xml(data), rows);
    else if (name === 'ed') fromIptc(data, rows);
    else if (name === 'fe') rows.add('Comment', decode(data));
    else if (name === 'e2' && ascii(data, 0, 12) === 'ICC_PROFILE\0' && data[12] === 1) more.add('Color', profileName(data.subarray(14)));
    else if (name === 'ICCP') more.add('Color', profileName(data));
    else if (name === 'iCCP') more.add('Color', profileName((await inflate(new Blob([data.slice(zero + 2)]), 4 * megabyte, 'deflate')).bytes));
    else if (['tEXt', 'zTXt', 'iTXt'].includes(name) && zero > 0) {
      const label = decode(data.subarray(0, zero));
      let at = zero + 1;
      const packed = name === 'zTXt' || name === 'iTXt' && data[at] === 1;
      if (name === 'zTXt') at++;
      if (name === 'iTXt') {
        at += 2;
        for (let i = 0; i < 2; i++) at = data.indexOf(0, at) + 1 || data.length; // The language and a translated label.
      }
      let text = data.subarray(at);
      if (packed) {
        const part = await inflate(new Blob([text.slice()]), 4 * megabyte, 'deflate');
        whole &&= part.whole;
        text = part.bytes;
      }
      if (label === 'XML:com.adobe.xmp') fromXmp(xml(text), rows);
      else rows.add(label, decode(text.subarray(0, 2000)));
    }
  }
  return whole && !(id === 'jpeg' && last !== 'da') && !(id === 'png' && last !== 'IEND');
}

async function office(id: string, zip: Zip, rows: Rows, more: Rows) {
  let whole = zip.whole;
  const paths = (pattern: RegExp) => zip.entries.filter(entry => pattern.test(entry.path));
  async function read(pattern: RegExp, most = 50) {
    const entries = paths(pattern);
    if (entries.length > most) whole = false;
    let text = '';
    for (const entry of entries.slice(0, most)) {
      const part = await zip.read(entry);
      whole &&= part.whole;
      text += xml(part.bytes);
    }
    return text;
  }
  const people = (text: string, tag: string, name: string) => [...text.matchAll(opening(tag))].map(match => attribute(match[2], name));

  let comments = 0;
  let changes = 0;
  const others: (string | undefined)[] = [];
  if (id.startsWith('od')) {
    const meta = await read(/^meta\.xml$/);
    const content = await read(/^content\.xml$/);
    rows.add('Author', ...values(meta, 'initial-creator'));
    rows.add('Last changed by', ...values(meta, 'creator'));
    rows.add('Printed by', ...values(meta, 'printed-by'));
    for (const [label, name] of [['Title', 'title'], ['Subject', 'subject'], ['Keywords', 'keyword'], ['Description', 'description'], ['Software', 'generator']]) {
      rows.add(label, ...values(meta, name));
    }
    rows.add('Custom details', ...labelled(meta, 'user-defined'));
    more.add('Pages', people(meta, 'document-statistic', 'page-count')[0]);
    more.add('Created', when(values(meta, 'creation-date')[0]));
    more.add('Changed', when(values(meta, 'date')[0]));
    comments = count(content, 'annotation');
    changes = count(content, 'changed-region');
    others.push(...values(content, 'creator'));
    const hidden = new Set([...content.matchAll(/<style:style\s([^<>]*)>\s*<style:table-properties\s([^<>]*)>/g)]
      .filter(match => attribute(match[2], 'display') === 'false').map(match => attribute(match[1], 'name')));
    rows.add('Hidden sheets', ...[...content.matchAll(opening('table'))].filter(match => hidden.has(attribute(match[2], 'style-name') ?? ''))
      .map(match => attribute(match[2], 'name')));
    if (paths(/^(Basic|Scripts)\/.+\/(?!script-lb|dialog-lb)[^/]+$/).length) rows.add('Macros', 'Yes. They can run code when the document is open.');
    if (/encryption-data/.test(await read(/^META-INF\/manifest\.xml$/))) more.add('Protection', 'Needs a password, so most details can’t be read.');
  } else {
    const core = await read(/^docProps\/core\.xml$/i);
    const app = await read(/^docProps\/app\.xml$/i);
    const custom = await read(/^docProps\/custom\.xml$/i);
    rows.add('Author', ...values(core, 'creator'));
    rows.add('Last changed by', ...values(core, 'lastModifiedBy'));
    rows.add('Company', ...values(app, 'Company'));
    rows.add('Manager', ...values(app, 'Manager'));
    for (const [label, name] of [['Title', 'title'], ['Subject', 'subject'], ['Keywords', 'keywords'], ['Category', 'category'], ['Description', 'description']]) {
      rows.add(label, ...values(core, name));
    }
    rows.add('Custom details', ...labelled(custom, 'property'));
    rows.add('Software', ...values(app, 'Application'));
    if (id === 'docx') more.add('Pages', ...values(app, 'Pages'));
    more.add('Created', when(values(core, 'created')[0]));
    more.add('Changed', when(values(core, 'modified')[0]));

    if (id === 'docx') {
      const body = await read(/^word\/(document|header|footer|footnotes|endnotes)\d*\.xml$/);
      const notes = await read(/^word\/comments\d*\.xml$/);
      const edits = 'ins|del|moveFrom|moveTo|cellIns|cellDel|\\w+PrChange';
      comments = count(notes, 'comment');
      changes = count(body, edits);
      others.push(...people(notes, 'comment', 'author'), ...people(body, edits, 'author'));
      if (/<(?:[\w.-]+:)?vanish\s*\/>/.test(body)) rows.add('Hidden text', 'Yes');
    } else if (id === 'xlsx') {
      const sheets = [...(await read(/^xl\/workbook\d*\.xml$/)).matchAll(opening('sheet'))].map(match => match[2]);
      if (sheets.length) more.add('Sheets', sheets.length.toLocaleString());
      else whole = false; // The binary .xlsb kind.
      rows.add('Hidden sheets', ...sheets.filter(sheet => /hidden/i.test(attribute(sheet, 'state') ?? '')).map(sheet => attribute(sheet, 'name')));
      const notes = await read(/^xl\/(.*\/)?comments?\d*\.xml$/, 500);
      comments = count(notes, 'comment');
      others.push(...values(notes, 'author').filter(name => !name.startsWith('tc={')), ...people(await read(/^xl\/persons\/[^/]+\.xml$/), 'person', 'displayName'));
    } else {
      const slides = paths(/^ppt\/slides\/slide\d+\.xml$/);
      more.add('Slides', slides.length.toLocaleString());
      let hidden = 0;
      for (const slide of slides.slice(0, 2000)) {
        const [first] = xml((await zip.read(slide, 4096)).bytes).matchAll(opening('sld'));
        if (!first) whole = false;
        else if (/^(0|false)$/.test(attribute(first[2], 'show') ?? '')) hidden++;
      }
      if (hidden) rows.add('Hidden slides', hidden.toLocaleString());
      let noted = 0;
      for (const entry of paths(/^ppt\/notesSlides\/notesSlide\d+\.xml$/).slice(0, 2000)) {
        // Page numbers are fields, so what is left is what someone typed.
        const text = xml((await zip.read(entry, megabyte)).bytes).split(/<(?:[\w.-]+:)?fld\s/).map((part, i) => i ? part.slice(part.search(/<\/(?:[\w.-]+:)?fld>/)) : part);
        if (values(text.join(''), 't').length) noted++;
      }
      if (noted) rows.add('Speaker notes', 'On ' + plural(noted, 'slide'));
      comments = count(await read(/^ppt\/comments\/[^/]+\.xml$/, 500), 'cm');
      others.push(...people(await read(/^ppt\/(commentAuthors|authors)\.xml$/), 'cmAuthor|author', 'name'));
    }
    const embedded = paths(/^(word|xl|ppt)\/embeddings\/./).length;
    if (embedded) rows.add('Embedded files', embedded.toLocaleString());
    if (paths(/(^|\/)vbaProject\.bin$|^xl\/macrosheets\//i).length) rows.add('Macros', 'Yes. They can run code when the document is open.');
  }
  const still = [comments && plural(comments, 'comment'), changes && plural(changes, 'tracked change')].filter(Boolean);
  if (still.length) rows.add('Still inside', still.join(' and '));
  rows.add('People in comments and changes', ...others);
  return whole;
}

async function pdf(bytes: Uint8Array, rows: Rows, more: Rows) {
  const { decodePDFRawStream, ParseSpeeds, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFRawStream, PDFStream, PDFString } = await import('@cantoo/pdf-lib');
  const options = { ignoreEncryption: true, updateMetadata: false, parseSpeed: ParseSpeeds.Fastest };
  let doc = await PDFDocument.load(bytes, options);
  // Reading an encrypted file again can lose this link, so keep the first one.
  const infoLink = doc.context.trailerInfo.Info;
  // Links are kept at the end of the file, so a cut-off copy can hide details without an error.
  const damaged = !ascii(bytes, Math.max(0, bytes.length - 2048), 2048).includes('%%EOF') || !(doc.context.lookup(doc.context.trailerInfo.Root) instanceof PDFDict) ||
    !doc.isEncrypted && doc.context.enumerateIndirectObjects().some(([, object]) => object instanceof PDFInvalidObject);
  if (doc.isEncrypted) {
    try {
      doc = await PDFDocument.load(bytes, { ...options, password: '' });
      more.add('Protection', 'Encrypted, but it opens without a password');
    } catch {
      more.add('Protection', 'Needs a password, or uses encryption this tool can’t read');
      return 'locked';
    }
  }
  const { context } = doc;
  const get = (dict: Dict, name: string) => context.lookup(dict.get(PDFName.of(name)));
  const text = (dict: Dict, name: string) => {
    const value = get(dict, name);
    try {
      return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : undefined;
    } catch {}
  };
  try { more.add('Pages', doc.getPageCount().toLocaleString()); } catch {}
  more.add('PDF version', /%PDF-(\d\.\d)/.exec(ascii(bytes, 0, 1024))?.[1]);

  const info = context.lookup(infoLink);
  if (info instanceof PDFDict) {
    for (const [label, name] of [['Author', 'Author'], ['Title', 'Title'], ['Subject', 'Subject'], ['Keywords', 'Keywords'], ['Made with', 'Creator'], ['Made with', 'Producer']]) {
      rows.add(label, text(info, name));
    }
    rows.add('Created', when(text(info, 'CreationDate')));
    rows.add('Changed', when(text(info, 'ModDate')));
    const usual = /^\/(Author|Title|Subject|Keywords|Creator|Producer|CreationDate|ModDate|Trapped)$/;
    for (const key of info.keys()) if (!usual.test(key.toString())) rows.add('Custom details', text(info, key.decodeText()) && key.decodeText() + ': ' + text(info, key.decodeText()));
  }
  const root = context.lookup(context.trailerInfo.Root);
  const metadata = root instanceof PDFDict && get(root, 'Metadata');
  if (metadata instanceof PDFRawStream) {
    try {
      const xmp = xml(decodePDFRawStream(metadata).decode()).slice(0, 4 * megabyte);
      for (const [label, name] of [['Author', 'creator'], ['Title', 'title'], ['Description', 'description'], ['Keywords', 'subject'], ['Made with', 'CreatorTool'], ['Made with', 'Producer']]) {
        rows.add(label, ...property(xmp, name));
      }
      if (!rows.has('Created')) rows.add('Created', when(property(xmp, 'CreateDate')[0]));
      if (!rows.has('Changed')) rows.add('Changed', when(property(xmp, 'ModifyDate')[0]));
    } catch {}
  }

  const attached: string[] = [];
  const people: (string | undefined)[] = [];
  let comments = 0;
  let script = false;
  let launch = false;
  const markup = /^\/(Text|FreeText|Highlight|Underline|StrikeOut|Squiggly|Ink|Square|Circle|Line|Polygon|PolyLine|Stamp|Caret)$/;
  const queue: [object: unknown, depth: number][] = context.enumerateIndirectObjects().map(([, object]) => [object, 0]);
  for (let entry; (entry = queue.pop());) {
    const [object, depth] = entry;
    const dict = object instanceof PDFStream ? object.dict : object;
    if (depth > 20) continue;
    if (dict instanceof PDFArray) for (const item of dict.asArray()) queue.push([item, depth + 1]);
    if (!(dict instanceof PDFDict)) continue;
    const action = get(dict, 'S');
    if (action === PDFName.of('JavaScript') || dict.has(PDFName.of('JS'))) script = true;
    if (action === PDFName.of('Launch')) launch = true;
    if (get(dict, 'EF') instanceof PDFDict) attached.push(text(dict, 'UF') || text(dict, 'F') || 'Unnamed file');
    const subtype = get(dict, 'Subtype');
    if (subtype instanceof PDFName && markup.test(subtype.toString()) && dict.has(PDFName.of('Rect')) && (dict.has(PDFName.of('T')) || dict.has(PDFName.of('Contents')))) {
      comments++;
      people.push(text(dict, 'T'));
    }
    for (const [, value] of dict.entries()) if (value instanceof PDFDict || value instanceof PDFArray) queue.push([value, depth + 1]);
  }
  rows.add('Attachments', ...attached);
  if (comments) rows.add('Still inside', plural(comments, 'comment'));
  rows.add('People in comments', ...people);
  if (script) rows.add('JavaScript', 'Yes. It can run when the PDF is open.');
  if (launch) rows.add('Opens other files', 'Yes. It can ask to open another file or program.');
  return damaged ? 'damaged' : 'whole';
}

// Older Office files hold named streams, and the names say what kind of file it is.
async function streams(file: Blob, head: Uint8Array) {
  const sector = 2 ** Math.min(uint(head, 30, 2, true), 12);
  const load = async (index: number) => new Uint8Array(await file.slice((index + 1) * sector, (index + 2) * sector).arrayBuffer());
  const names: string[] = [];
  let index = uint(head, 48, 4, true);
  for (let i = 0; i < 16 && index < 0xfffffffa; i++) {
    const block = await load(index);
    if (!i && ascii(block, 80, 16) === '\x84\x10\x0c\0\0\0\0\0\xc0\0\0\0\0\0\0F') names.push('installer');
    for (let entry = 0; entry + 128 <= block.length; entry += 128) {
      names.push(new TextDecoder('utf-16le').decode(block.subarray(entry, entry + Math.max(0, Math.min(uint(block, entry + 64, 2, true) - 2, 64)))));
    }
    // The table that links each block to its next one is listed in the header.
    const table = Math.floor(index / (sector / 4));
    if (table >= 109) break;
    index = uint(await load(uint(head, 76 + table * 4, 4, true)), index % (sector / 4) * 4, 4, true);
  }
  return names;
}

const firstBytes = (head: Uint8Array) => {
  const bytes = [...head.subarray(0, 16)];
  const text = bytes.map(byte => byte > 32 && byte < 127 ? String.fromCharCode(byte) : '.').join('');
  return bytes.map(byte => byte.toString(16).padStart(2, '0').toUpperCase()).join(' ') + (/\w\w/.test(text) ? ' (' + text + ')' : '');
};

export async function look(file: Blob, name: string): Promise<Report> {
  const rows = new Rows();
  const more = new Rows();
  const head = new Uint8Array(await file.slice(0, 65_536).arrayBuffer());
  more.add('File size', plural(file.size, 'byte'));
  if (!file.size) return { id: 'empty', type: 'Empty file', tone: 'plain', note: 'There is nothing in this file.', found: [], more: more.list(), checked: 'There is nothing to check.' };

  const signature = identify(head, file.size, name);
  const zip = signature === 'zip' ? await openZip(file) : null;
  const names = zip?.entries.map(entry => entry.path);
  const type = zip?.entries.find(entry => entry.path === 'mimetype');
  const id = names ? identify(head, file.size, name, { names, mime: type && decode((await zip!.read(type, 200)).bytes).trim() }) :
    signature === 'ole' ? identify(head, file.size, name, { names: await streams(file, head) }) : signature;
  const kind = kinds.get(id);
  let searched = false;
  let left = 'This tool doesn’t look for private details in this type of file.';
  const partial = 'Part of this file is damaged or too large to check, so some details may be missing.';

  try {
    if (['jpeg', 'png', 'webp', 'avif', 'heic', 'tiff'].includes(id)) {
      const bytes = new Uint8Array(await file.slice(0, limits.picture).arrayBuffer());
      left = await picture(id, bytes, rows, more) && file.size <= limits.picture ? 'Only written details were checked, not what the picture shows.' : partial;
      searched = left !== partial;
    } else if (id === 'gif' || id === 'bmp') {
      const [width, height] = dimensions(id, head)!;
      more.add('Size', width.toLocaleString() + ' × ' + height.toLocaleString() + ' px');
    } else if (zip && ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'odg'].includes(id)) {
      left = await office(id, zip, rows, more) ? 'Pictures and files placed inside the document were not checked.' : partial;
      searched = left !== partial;
    } else if (id === 'pdf') {
      if (file.size > limits.pdf) left = 'This PDF is over 200 MB, so this tool did not look inside.';
      else {
        const state = await pdf(new Uint8Array(await file.arrayBuffer()), rows, more);
        left = state === 'locked' ? 'This PDF needs a password, so this tool could not check what it reveals.' : state === 'damaged' ? partial :
          'The pages themselves, and pictures or files inside the PDF, were not checked.';
        searched = state === 'whole';
      }
    } else if (zip) {
      const inside = zip.entries.filter(entry => !entry.path.endsWith('/'));
      more.add('Files inside', inside.length.toLocaleString() + (zip.whole ? '' : ' or more'));
      if (id === 'zip') more.add('Programs inside', ...inside.map(entry => entry.path).filter(isProgram));
      if (zip.entries.some(entry => entry.locked)) more.add('Protection', 'Some files need a password');
    } else if (id === 'svg' || id === 'html') {
      const text = decode(new Uint8Array(await file.slice(0, 32 * megabyte).arrayBuffer()));
      if (/<(?:[\w.-]+:)?script[\s/>]|\son\w+\s*=\s*["']/i.test(text)) more.add('Scripts', 'Yes. They can run when a browser opens the file.');
    } else if (id === 'gzip' && head[3] & 8) {
      const start = head[3] & 4 ? 12 + uint(head, 10, 2, true) : 10;
      more.add('Name before compression', decode(head.subarray(start, Math.max(start, head.indexOf(0, start)))));
    }
  } catch {
    left = partial;
  }
  if (!kind || kind.group === 'program') more.add('Starts with', firstBytes(head));
  const found = rows.list();
  const checked = (searched && !found.length ? 'No private details found in the places this tool checks. ' : '') + left;
  return { id, type: kind?.label ?? 'Unknown type', ...compareName(name, id), found, more: more.list(), checked };
}

function isProgram(path: string) {
  const ending = extension(path);
  return ending !== '' && [...kinds.values()].some(({ id, group, names }) =>
    names.includes(ending) && (group === 'program' || ['batch', 'powershell', 'vbscript'].includes(id)));
}
