import { ascii, uint } from './exif.ts';

type Group = 'picture' | 'document' | 'text' | 'media' | 'archive' | 'program' | 'script' | 'other';
export type Kind = { id: string; label: string; group: Group; names: string[] };

// Order matters when two types share an extension: a name stands for the first one.
const list: [id: string, label: string, group: Group, names: string][] = [
  ['jpeg', 'JPEG image', 'picture', 'jpg jpeg jpe jfif'],
  ['png', 'PNG image', 'picture', 'png apng'],
  ['gif', 'GIF image', 'picture', 'gif'],
  ['webp', 'WebP image', 'picture', 'webp'],
  ['avif', 'AVIF image', 'picture', 'avif avifs'],
  ['heic', 'HEIC image', 'picture', 'heic heif hif'],
  ['tiff', 'TIFF image', 'picture', 'tif tiff dng nef arw cr2 pef srw'],
  ['bmp', 'BMP image', 'picture', 'bmp dib'],
  ['ico', 'Icon', 'picture', 'ico cur'],
  ['psd', 'Photoshop image', 'picture', 'psd psb'],
  ['jxl', 'JPEG XL image', 'picture', 'jxl'],
  ['svg', 'SVG image', 'picture', 'svg'],
  ['pdf', 'PDF document', 'document', 'pdf ai'],
  ['docx', 'Word document', 'document', 'docx docm dotx dotm'],
  ['xlsx', 'Excel workbook', 'document', 'xlsx xlsm xltx xltm xlsb xlam'],
  ['pptx', 'PowerPoint presentation', 'document', 'pptx pptm potx potm ppsx ppsm'],
  ['doc', 'Older Word document', 'document', 'doc'],
  ['xls', 'Older Excel workbook', 'document', 'xls xlt xla'],
  ['ppt', 'Older PowerPoint presentation', 'document', 'ppt pps'],
  ['msg', 'Outlook message', 'document', 'msg oft'],
  ['locked', 'Password-protected Office file', 'document', 'docx docm xlsx xlsm xlsb pptx pptm'],
  ['ole', 'Older Office or Windows file', 'other', 'doc xls ppt msg vsd mpp db'],
  ['odt', 'OpenDocument text', 'document', 'odt ott'],
  ['ods', 'OpenDocument spreadsheet', 'document', 'ods ots'],
  ['odp', 'OpenDocument presentation', 'document', 'odp otp'],
  ['odg', 'OpenDocument drawing', 'document', 'odg otg'],
  ['epub', 'EPUB book', 'document', 'epub'],
  ['rtf', 'Rich text document', 'document', 'rtf doc'],
  ['ps', 'PostScript document', 'document', 'ps eps ai'],
  ['apk', 'Android app', 'program', 'apk'],
  ['jar', 'Java program', 'program', 'jar war ear'],
  ['zip', 'ZIP archive', 'archive', 'zip'],
  ['gzip', 'GZIP file', 'archive', 'gz tgz svgz'],
  ['7z', '7z archive', 'archive', '7z'],
  ['rar', 'RAR archive', 'archive', 'rar'],
  ['tar', 'TAR archive', 'archive', 'tar'],
  ['bzip2', 'bzip2 file', 'archive', 'bz2 tbz2'],
  ['xz', 'XZ file', 'archive', 'xz txz'],
  ['zstd', 'Zstandard file', 'archive', 'zst'],
  ['cab', 'Windows cabinet', 'archive', 'cab'],
  ['iso', 'Disc image', 'archive', 'iso img'],
  ['mp3', 'MP3 audio', 'media', 'mp3'],
  ['wav', 'WAV audio', 'media', 'wav'],
  ['flac', 'FLAC audio', 'media', 'flac'],
  ['ogg', 'Ogg audio or video', 'media', 'ogg oga ogv opus'],
  ['mp4', 'MP4 video or audio', 'media', 'mp4 m4v m4a m4b 3gp 3g2'],
  ['mov', 'QuickTime video', 'media', 'mov qt'],
  ['webm', 'WebM video or audio', 'media', 'webm weba'],
  ['mkv', 'Matroska video', 'media', 'mkv mka mk3d'],
  ['avi', 'AVI video', 'media', 'avi'],
  ['exe', 'Windows program', 'program', 'exe dll scr com sys ocx cpl drv efi mui ax'],
  ['msi', 'Windows installer', 'program', 'msi msp'],
  ['lnk', 'Windows shortcut', 'program', 'lnk'],
  ['macho', 'macOS program', 'program', 'dylib'],
  ['elf', 'Linux program', 'program', 'so o ko elf appimage'],
  ['class', 'Compiled Java class', 'program', 'class'],
  ['dex', 'Android program code', 'program', 'dex'],
  ['wasm', 'WebAssembly program', 'program', 'wasm'],
  ['sqlite', 'SQLite database', 'other', 'sqlite sqlite3 db db3'],
  ['font', 'Font', 'other', 'ttf otf ttc otc woff woff2'],
  ['json', 'JSON', 'text', 'json geojson webmanifest map ipynb har'],
  ['html', 'HTML page', 'text', 'html htm xhtml mhtml'],
  ['xml', 'XML', 'text', 'xml xsd xsl xslt rss atom kml gpx plist xaml resx csproj'],
  ['batch', 'Windows batch script', 'script', 'bat cmd'],
  ['powershell', 'PowerShell script', 'script', 'ps1 psm1 psd1'],
  ['vbscript', 'Windows script', 'script', 'vbs vbe wsf wsh hta jse'],
  ['script', 'Script', 'script', 'sh bash zsh fish command js mjs cjs py pyw rb pl php lua tcl applescript scpt'],
  ['text', 'Plain text', 'text', 'txt text md markdown csv tsv tab log yaml yml toml ini cfg conf env properties ' +
    'css scss less ts tsx jsx vue c h cc cpp hpp cs java kt go rs swift sql r tex bib srt vtt ics vcf eml diff patch asc pem crt jsonl ndjson reg url'],
];
export const kinds = new Map(list.map(([id, label, group, names]) => [id, { id, label, group, names: names.split(' ') } as Kind]));
const named = (name: string) => [...kinds.values()].find(kind => kind.names.includes(name));

const starts: [string, string, number?][] = [
  ['jpeg', '\xff\xd8\xff'], ['png', '\x89PNG\r\n\x1a\n'], ['gif', 'GIF87a'], ['gif', 'GIF89a'],
  ['tiff', 'II*\0'], ['tiff', 'MM\0*'], ['psd', '8BPS\0'], ['jxl', '\xff\x0a'], ['jxl', '\0\0\0\x0cJXL '],
  ['pdf', '%PDF-'], ['ps', '%!PS'], ['ps', '\xc5\xd0\xd3\xc6'], ['rtf', '{\\rtf'], ['zip', 'PK\x03\x04'], ['zip', 'PK\x05\x06'],
  ['gzip', '\x1f\x8b\x08'], ['7z', '7z\xbc\xaf\x27\x1c'], ['rar', 'Rar!\x1a\x07'], ['xz', '\xfd7zXZ\0'],
  ['zstd', '\x28\xb5\x2f\xfd'], ['cab', 'MSCF\0\0\0\0'], ['iso', 'CD001', 0x8001],
  ['mp3', 'ID3\x02'], ['mp3', 'ID3\x03'], ['mp3', 'ID3\x04'], ['flac', 'fLaC'], ['ogg', 'OggS'], ['elf', '\x7fELF'], ['ole', '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'],
  ['lnk', 'L\0\0\0\x01\x14\x02\0'], ['macho', '\xfe\xed\xfa\xce'], ['macho', '\xfe\xed\xfa\xcf'],
  ['macho', '\xce\xfa\xed\xfe'], ['macho', '\xcf\xfa\xed\xfe'], ['dex', 'dex\n0'], ['wasm', '\0asm'],
  ['sqlite', 'SQLite format 3\0'], ['font', 'OTTO\0'], ['font', 'wOFF'], ['font', 'wOF2'], ['font', 'ttcf\0'], ['font', 'true\0'],
];

// MP3 without tags has only a short marker, so its second frame has to be where the first says.
function mp3(head: Uint8Array) {
  const size = (at: number) => {
    const [a, b, c] = head.subarray(at, at + 3);
    const rate = [44100, 48000, 32000][c >> 2 & 3];
    const speed = c >> 4;
    if (a !== 0xff || (b & 0xe6) !== 0xe2 || (b & 0x18) === 8 || !rate || !speed || speed === 15) return 0;
    const first = (b & 0x18) === 0x18;
    const kilobits = (first ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] :
      [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[speed];
    const divide = first ? 1 : (b & 0x18) === 0x10 ? 2 : 4;
    return Math.floor((first ? 144000 : 72000) * kilobits / (rate / divide)) + (c >> 1 & 1);
  };
  const first = size(0);
  return first > 0 && (first >= head.length || size(first) > 0);
}

function tar(head: Uint8Array) {
  if (head.length < 512 || !head[0]) return false;
  let sum = 8 * 32;
  for (let i = 0; i < 512; i++) if (i < 148 || i >= 156) sum += head[i];
  return parseInt(ascii(head, 148, 8).replace(/^[ \0]+/, ''), 8) === sum;
}

// Returns the text of a file's start, or null when it holds something else.
export function asText(head: Uint8Array, whole: boolean) {
  const [a, b] = head;
  if (a === 0xff && b === 0xfe || a === 0xfe && b === 0xff) {
    const text = new TextDecoder(a === 0xff ? 'utf-16le' : 'utf-16be').decode(head);
    return /[\0-\x08\x0e-\x1a\ufffd]/.test(text.slice(0, -1)) ? null : text;
  }
  for (const byte of head) if (byte < 32 && (byte < 9 || byte > 13) && byte !== 27) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: !whole });
  } catch {
    // Older encodings. Other data this long would have had a control character by now.
    let high = 0;
    for (const byte of head) if (byte > 127) high++;
    return high < head.length * (head.length > 256 ? .95 : .3) ? new TextDecoder('windows-1252').decode(head) : null;
  }
}

function markup(text: string, whole: boolean): string | undefined {
  let rest = text.trimStart();
  for (;;) {
    const end = rest.startsWith('<!--') ? rest.indexOf('-->') + 2 : rest.startsWith('<?') ? rest.indexOf('?>') + 1 : 0;
    if (end < 3) break;
    rest = rest.slice(end + 1).trimStart();
  }
  const [, type = '', tag = ''] = /^(?:<!doctype\s+([\w:]+)[^<>[]*(?:\[[^\]]*\]\s*)?>\s*)?(?:<([\w:.-]+))?/i.exec(rest) ?? [];
  const root = (type || tag).toLowerCase().replace(/^svg:/, '');
  if (root === 'svg') return 'svg';
  if (/^(html|head|body|script|style|meta|table|div|iframe)$/.test(root)) return 'html';
  if (/^<\?xml\s/i.test(text.trimStart()) || type) return 'xml';
  if (/^\s*[[{]/.test(text)) {
    if (!whole) return /^\s*(\{\s*"(?:[^"\\]|\\.)*"\s*:|\[\s*([[{"\d-]|true|false|null))/.test(text) ? 'json' : undefined;
    try {
      JSON.parse(text.replace(/^\ufeff/, ''));
      return 'json';
    } catch {}
  }
  if (tag && whole && rest.trimEnd().endsWith('</' + tag + '>')) return 'xml';
}

function textKind(text: string, whole: boolean, name: string) {
  const start = text.replace(/^\ufeff/, '').trimStart().slice(0, 4000);
  const expected = named(name);
  if (start.startsWith('#!') || start.startsWith('<?php')) return 'script';
  // Scripts have no signature, so the name decides when the contents are text.
  if (expected?.group === 'script' || expected?.id === 'text') return expected.id;
  if (/^(@echo off|@?setlocal\b)/i.test(start)) return 'batch';
  if (/\b(WScript\.|CreateObject\s*\(\s*")|<(job|hta:application)\b/i.test(start)) return 'vbscript';
  if (/\b(Invoke-Expression|Invoke-WebRequest|IEX\s*[($]|New-Object\s+(System\.)?Net|Set-ExecutionPolicy|powershell(\.exe)?\s+-)/i.test(start)) return 'powershell';
  return markup(text.replace(/^\ufeff/, ''), whole) ?? 'text';
}

// Recognizes a type from the first 64 KB. `inside` lists what a ZIP or OLE file holds.
export function identify(head: Uint8Array, size: number, name: string, inside: { names?: string[]; mime?: string } = {}): string {
  const whole = head.length >= size;
  const is = (text: string, at = 0) => ascii(head, at, text.length) === text;
  const { names = [], mime = '' } = inside;

  if (is('MZ') && (is('PE\0\0', uint(head, 60, 4, true)) || asText(head, whole) === null)) return 'exe';
  if (is('\xca\xfe\xba\xbe')) return uint(head, 4, 4) < 45 ? 'macho' : 'class';
  if (is('\0\x01\0\0') && head[4] === 0 && head[5] > 0 && head[5] < 128 && /^[\x20-\x7e]{4}$/.test(ascii(head, 12, 4))) return 'font';
  if (is('RIFF')) for (const [id, type] of [['webp', 'WEBP'], ['wav', 'WAVE'], ['avi', 'AVI ']]) if (is(type, 8)) return id;
  if (is('BM') && [12, 40, 52, 56, 64, 108, 124].includes(uint(head, 14, 4, true))) return 'bmp';
  if ((is('\0\0\x01\0') || is('\0\0\x02\0')) && uint(head, 4, 2, true) > 0 && uint(head, 18, 4, true) >= 22 && head[9] === 0) return 'ico';
  if (/^BZh[1-9]1AY&SY/.test(ascii(head, 0, 10))) return 'bzip2';
  if (is('\x1a\x45\xdf\xa3')) return ascii(head, 0, 100).includes('webm') ? 'webm' : 'mkv';
  if (is('ftyp', 4)) {
    const brands = ascii(head, 8, Math.min(uint(head, 0, 4), 256) - 8);
    if (/avi[fs]/.test(brands)) return 'avif';
    if (/^(hei|hev|mif1|msf1)/.test(brands)) return 'heic';
    if (/^jxl /.test(brands)) return 'jxl';
    return brands.startsWith('qt') ? 'mov' : 'mp4';
  }
  if (['moov', 'mdat', 'wide', 'free', 'skip'].some(type => is(type, 4)) && (uint(head, 0, 4) >= 8 && uint(head, 0, 4) <= size || uint(head, 0, 4) === 1)) return 'mov';

  const found = starts.find(([, text, at]) => is(text, at))?.[0];
  if (found === 'zip') {
    if (names.includes('[Content_Types].xml')) {
      for (const [id, folder] of [['docx', 'word/'], ['xlsx', 'xl/'], ['pptx', 'ppt/']]) if (names.some(path => path.startsWith(folder))) return id;
    }
    const types: Record<string, string> = { text: 'odt', spreadsheet: 'ods', presentation: 'odp', graphics: 'odg' };
    const open = /^application\/vnd\.oasis\.opendocument\.(\w+)/.exec(mime);
    if (open && types[open[1]]) return types[open[1]];
    if (mime.startsWith('application/epub+zip')) return 'epub';
    if (names.includes('AndroidManifest.xml')) return 'apk';
    if (names.includes('META-INF/MANIFEST.MF')) return 'jar';
    return 'zip';
  }
  if (found === 'ole') {
    for (const [id, stream] of [['locked', 'EncryptedPackage'], ['msi', 'installer'], ['doc', 'WordDocument'], ['xls', 'Workbook'],
      ['xls', 'Book'], ['ppt', 'PowerPoint Document'], ['msg', '__properties_version1.0']]) if (names.includes(stream)) return id;
  }
  if (found) return found;
  if (tar(head)) return 'tar';
  if (mp3(head)) return 'mp3';
  // Readers accept a PDF that starts with up to 1 KB of something else.
  const early = ascii(head, 0, 1024).search(/%PDF-\d\.\d/);
  if (early > 0 && ascii(head, early, 4096).includes(' obj')) return 'pdf';
  const text = size ? asText(head, whole) : null;
  return text === null ? '' : textKind(text, whole, extension(name));
}

export function extension(name: string) {
  return /[^./\\]\s*\.([\w-]{1,16})\s*$/.exec(name)?.[1].toLowerCase() ?? '';
}

const a = (label: string) => (/^([AEIOaeio]|HTML|MP3|SVG|XZ)/.test(label) ? 'an ' : 'a ') + label;
const uncountable = /^(JSON|XML|Plain text|Android program code|.* (audio|video|text)|.*audio or video|.*video or audio)$/;
const phrase = (label: string) => {
  const middle = /^(Plain|Older|Password|Rich|Compiled|Script|Font|Icon|Disc)/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;
  return uncountable.test(label) ? middle : a(middle);
};

const claim = (kind: Kind) => 'The name says ' + kind.label.replace(/ (document|image|archive|file)$/, '').replace(/^Plain/, 'plain') + ', but the contents ';

// Mismatches that many apps open anyway. Pictures under another picture's name are handled below.
const harmless = new Set(['mp4 mov', 'mov mp4', 'webm mkv', 'mkv webm', 'doc docx', 'doc rtf', 'doc html', 'doc xml', 'docx doc', 'rtf doc',
  'xls xlsx', 'xls html', 'xls xml', 'xls text', 'xls json', 'xlsx xls', 'ppt pptx', 'pptx ppt', 'zip docx', 'zip xlsx', 'zip pptx', 'zip odt',
  'zip ods', 'zip odp', 'zip odg', 'zip epub', 'xml svg', 'xml html', 'html xml', 'text svg', 'jar zip', 'apk zip']);

export type Verdict = { note: string; tone: 'good' | 'plain' | 'bad' };

export function compareName(name: string, id: string): Verdict {
  const kind = kinds.get(id);
  const ext = extension(name);
  const expected = named(ext);
  const contents = kind ? 'The contents are ' + phrase(kind.label) + '.' : 'This tool doesn’t recognize the contents.';

  // These characters reverse part of a name on screen, so a program can appear to end in ".pdf".
  if (/[\u202a-\u202e\u2066-\u2069]/.test(name)) {
    return { tone: 'bad', note: 'The name has hidden characters that can disguise its ending. ' + (ext && 'It really ends in .' + ext + '. ') + contents };
  }
  if (kind?.group === 'program' || kind?.group === 'script') {
    const honest = kind.names.includes(ext);
    const claimed = honest ? named(extension(name.replace(/\s*\.[^.]*$/, ''))) : expected;
    const disguised = claimed && (claimed.group === 'picture' || claimed.group === 'document' ||
      kind.group === 'program' && !['program', 'script'].includes(claimed.group) && !(claimed.id === 'zip' && ['jar', 'apk'].includes(id)));
    if (disguised) {
      return { tone: 'bad', note: (honest ? 'The name looks like ' + phrase(claimed.label) + ', but the contents ' : claim(claimed)) +
        'are ' + phrase(kind.label) + '. Don’t open it unless you know why.' };
    }
    return { tone: 'plain', note: (honest ? 'The contents match the name.' : contents) + ' Opening it can run code, so be sure you trust where it came from.' };
  }
  if (!ext) return { tone: 'plain', note: 'The name has no ending to compare. ' + contents };
  if (!kind) {
    // Text can be in an old encoding, and a few endings are shared with formats this tool doesn't know.
    const vague = !expected || ['script', 'text'].includes(expected.group) || ['ole', 'elf', 'iso', 'sqlite'].includes(expected.id);
    return vague ? { tone: 'plain', note: contents } :
      { tone: 'bad', note: claim(expected) + 'don’t start like one. The file may be damaged, or something else.' };
  }
  if (kind.names.includes(ext)) return { tone: 'good', note: 'The contents match the name.' };
  if (!expected) {
    return { tone: 'plain', note: 'This tool doesn’t know .' + ext + ' files. ' + (id === 'zip' ? 'The contents are a ZIP archive, as in many other formats.' : contents) };
  }
  if (expected.id === 'json' && kind.group === 'text') return { tone: 'plain', note: 'The contents are text that doesn’t look like JSON.' };
  const says = claim(expected) + 'are ' + phrase(kind.label) + '.';
  if (expected.group === 'program' && kind.group === 'text') return { tone: 'plain', note: says };
  const pictures = expected.group === 'picture' && kind.group === 'picture' && expected.id !== 'svg' && id !== 'svg';
  return pictures || harmless.has(expected.id + ' ' + id) || expected.group === 'text' && kind.group === 'text' ?
    { tone: 'plain', note: says + ' Many apps open it anyway.' } : { tone: 'bad', note: says };
}
