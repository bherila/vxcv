import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { gzipSync, strToU8, zipSync, zlibSync } from 'fflate';
import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { checksum, compareChecksum, parseChecksums, sums } from '../tools/lib/checksums.ts';
import { look, when } from '../tools/lib/file-details.ts';
import { compareName, extension, identify, kinds } from '../tools/lib/file-types.ts';
import { inflate, openZip } from '../tools/lib/zip-entries.ts';
import { avif, exif, jpeg, png, webp } from './pictures.mjs';

const latin = text => Uint8Array.from(text, char => char.charCodeAt(0));
const pad = (start, length = 600) => { const out = new Uint8Array(length); out.set(typeof start === 'string' ? latin(start) : start); return out; };
const inspect = (bytes, name) => look(new Blob([typeof bytes === 'string' ? strToU8(bytes) : bytes]), name);
const found = report => Object.fromEntries(report.found);
const more = report => Object.fromEntries(report.more);

// Only headers: none of these files can run.
const program = pad('MZ');
program.set([128, 0, 0, 0], 60);
program.set(latin('PE\0\0'), 128);
const tar = pad('notes.txt');
tar.set(latin('0000644\0'), 100);
tar.set(latin('        '), 148);
tar.set(latin(tar.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 '), 148);
const frame = pad([0xff, 0xfb, 0x90, 0x00], 1000);
frame.set([0xff, 0xfb, 0x90, 0x00], 417);
const office = (folder, files = {}) => zipSync({ '[Content_Types].xml': strToU8('<Types/>'), [folder + '/x.xml']: strToU8('<x/>'),
  ...Object.fromEntries(Object.entries(files).map(([path, text]) => [path, typeof text === 'string' ? strToU8(text) : text])) });
const open = (mime, files = {}) => zipSync({ mimetype: [strToU8(mime), { level: 0 }],
  ...Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])) });
function ole(name) {
  const bytes = pad('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', 2048);
  bytes[30] = 9;
  bytes.set([255, 255, 255, 255], 76);
  bytes.set([0, 0, 0, 0], 48);
  for (const [i, text] of ['Root Entry', name].entries()) {
    bytes.set(new Uint8Array(new Uint16Array([...text].map(char => char.charCodeAt(0))).buffer), 512 + i * 128);
    bytes[512 + i * 128 + 64] = text.length * 2 + 2;
  }
  return bytes;
}

const samples = {
  'a.jpg': ['jpeg', jpeg()], 'b.jpeg': ['jpeg', jpeg()], 'a.png': ['png', png()], 'a.webp': ['webp', webp()], 'a.avif': ['avif', avif()],
  'a.heic': ['heic', avif({ brand: 'heic' })], 'a.gif': ['gif', pad('GIF89a')], 'a.tif': ['tiff', exif({ main: { 0x10f: 'Acme' } })],
  'a.bmp': ['bmp', pad('BM\0\0\0\0\0\0\0\0\0\0\0\0\x28\0\0\0\x02\0\0\0\xfe\xff\xff\xff')], 'a.pdf': ['pdf', pad('%PDF-1.7\n')],
  'late.pdf': ['pdf', strToU8('junk\0\r\n%PDF-1.4\n1 0 obj\n<<>>\nendobj')],
  'a.svg': ['svg', strToU8('\ufeff<?xml version="1.0"?>\n<!-- drawing -->\n<!DOCTYPE svg PUBLIC "a" "b" [<!ENTITY x "y">]>\n<svg xmlns="http://www.w3.org/2000/svg"/>')],
  'a.zip': ['zip', zipSync({ 'a.txt': strToU8('a') })], 'empty.zip': ['zip', zipSync({})], 'a.docx': ['docx', office('word')], 'a.xlsm': ['xlsx', office('xl')],
  'a.pptx': ['pptx', office('ppt')], 'a.odt': ['odt', open('application/vnd.oasis.opendocument.text')], 'a.epub': ['epub', open('application/epub+zip')],
  'a.jar': ['jar', zipSync({ 'META-INF/MANIFEST.MF': strToU8('x') })], 'a.apk': ['apk', zipSync({ 'META-INF/MANIFEST.MF': strToU8('x'), 'AndroidManifest.xml': strToU8('x') })],
  'a.gz': ['gzip', gzipSync(strToU8('a'))], 'a.7z': ['7z', pad('7z\xbc\xaf\x27\x1c')], 'a.rar': ['rar', pad('Rar!\x1a\x07\x01\0')], 'a.tar': ['tar', tar],
  'tagged.mp3': ['mp3', pad('ID3\x04')], 'plain.mp3': ['mp3', frame], 'a.wav': ['wav', pad('RIFF\x40\0\0\0WAVEfmt ')], 'a.flac': ['flac', pad('fLaC\0')],
  'a.ogg': ['ogg', pad('OggS\0')], 'a.mp4': ['mp4', pad('\0\0\0\x14ftypisom\0\0\0\0isom')], 'a.mov': ['mov', pad('\0\0\0\x14ftypqt  \0\0\0\0qt  ')],
  'old.mov': ['mov', pad('\0\0\0\x08wide\0\0\0\0mdat')], 'a.webm': ['webm', pad('\x1a\x45\xdf\xa3\x01\0\0\0\0\0\0\x1f\x42\x82\x84webm')],
  'setup.exe': ['exe', program], 'a.msi': ['ole', pad('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')], 'a.dylib': ['macho', pad('\xcf\xfa\xed\xfe\x07')],
  'fat.dylib': ['macho', pad('\xca\xfe\xba\xbe\0\0\0\x02')], 'a.class': ['class', pad('\xca\xfe\xba\xbe\0\0\0\x41')], 'a.so': ['elf', pad('\x7fELF\x02')],
  'a.lnk': ['lnk', pad('L\0\0\0\x01\x14\x02\0')], 'a.sqlite': ['sqlite', pad('SQLite format 3\0')], 'a.ttf': ['font', pad('\0\x01\0\0\0\x10\0\0\0\0\0\0GDEF')],
  'a.woff2': ['font', pad('wOF2\0')], 'a.doc': ['doc', ole('WordDocument')], 'a.xls': ['xls', ole('Workbook')], 'locked.docx': ['locked', ole('EncryptedPackage')],
  'a.txt': ['text', strToU8('Hello\n')], 'greek.txt': ['text', strToU8('Καλημέρα κόσμε')], 'a.json': ['json', strToU8(' {"a": [1, 2]}\n')], 'list.json': ['json', strToU8('[]')],
  'a.xml': ['xml', strToU8('<?xml version="1.0"?><note/>')], 'bare.xml': ['xml', strToU8('<note><to>x</to></note>\n')],
  'a.html': ['html', strToU8('<!-- hi --><!DOCTYPE html><html lang="en">')], 'a.csv': ['text', strToU8('a,b\n1,2\n')],
  'a.sh': ['script', strToU8('#!/bin/sh\necho hi\n')], 'a.ps1': ['powershell', strToU8('Write-Host hi')], 'a.bat': ['batch', strToU8('echo hi')],
  'old.txt': ['text', latin('caf\xe9 cr\xe8me')], 'wide.txt': ['text', new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([...'hello'].map(c => c.charCodeAt(0))).buffer)])],
};

test('each type is recognized by its contents and matches its usual name', async () => {
  for (const [name, [id, bytes]] of Object.entries(samples)) {
    const report = await inspect(bytes, name);
    assert.equal(report.id, id, name);
    assert.notEqual(report.type, 'Unknown type', name);
    if (name === 'a.msi') continue;
    assert.notEqual(report.tone, 'bad', name + ': ' + report.note);
    assert.match(report.note, /^The contents match the name\./, name);
    // The name must not decide what a file with a signature is.
    if (!['text', 'script', 'powershell', 'batch'].includes(id)) assert.equal((await inspect(bytes, 'file')).id, id, name);
  }
});

test('look-alikes are not mistaken for the real thing', () => {
  const id = (bytes, name = 'file') => identify(typeof bytes === 'string' ? strToU8(bytes) : bytes, bytes.length, name);
  assert.equal(id('MZ is a German car plate.'), 'text');
  assert.equal(id('BM is a brand'), 'text');
  assert.equal(id('ID3 tags describe music'), 'text');
  assert.equal(id('the free world'), 'text');
  assert.equal(id('RIFF raff'), 'text');
  assert.equal(id('A PDF starts with %PDF-1.7 and then more.'), 'text');
  assert.equal(id('{ not json'), 'text');
  assert.equal(id('<3 you'), 'text');
  assert.equal(id('<!-- unfinished'), 'text');
  assert.equal(id('IEX($x)'), 'powershell');
  assert.equal(id('Use IEX($x) in PowerShell', 'notes.md'), 'text');
  assert.equal(id(new Uint8Array(1000)), '');
  assert.equal(id(new Uint8Array(1000).fill(255)), '');
  assert.equal(id(new Uint8Array([1])), '');
  // Text cut in the middle of a character is still text.
  const cut = strToU8('é'.repeat(100)).subarray(0, 101);
  assert.equal(identify(cut, 200, 'a.txt'), 'text');
});

test('harmless names pass without a warning', async () => {
  const cases = { 'a.jpg': png(), 'photo.jpeg': jpeg(), 'PHOTO.JPG': jpeg(), 'clip.mp4': samples['a.mov'][1], 'clip.mov': samples['a.mp4'][1], 'report.zip': office('word'),
    'report.doc': office('word'), 'table.xls': strToU8('<html><table>'), 'data.txt': strToU8('{"a":1}'), 'logo.xml': samples['a.svg'][1], 'page.txt': samples['a.html'][1],
    'theme.xyz': zipSync({ 'a.txt': strToU8('a') }), 'noext': png(), '.gitignore': strToU8('dist'), 'tutor.ko': strToU8('text'), 'x.crt': pad([0x30, 0x82, 1]), 'app.zip': samples['a.jar'][1] };
  for (const [name, bytes] of Object.entries(cases)) {
    const report = await inspect(bytes, name);
    assert.notEqual(report.tone, 'bad', name + ': ' + report.note);
  }
});

test('a program or script behind another name gets a clear warning', async () => {
  const warned = async (name, bytes, pattern) => {
    const { note, tone } = await inspect(bytes, name);
    assert.equal(tone, 'bad', name);
    assert.match(note, pattern, name);
  };
  const stop = /Don’t open it unless you know why/;
  await warned('invoice.pdf', program, /^The name says PDF document, but the contents are a Windows program\. Don’t open/);
  await warned('invoice.pdf.exe', program, /^The name looks like a PDF document, but the contents are a Windows program\. Don’t open/);
  await warned('photo.jpg    .exe', program, stop);
  await warned('photo.jpg.scr', program, stop);
  await warned('movie.mp4', program, stop);
  await warned('files.zip', program, stop);
  await warned('readme.txt', program, stop);
  await warned('photo.jpg', strToU8('#!/bin/sh\necho hi'), stop);
  await warned('photo.jpg', strToU8('@echo off\r\necho hi'), stop);
  await warned('letter.docx', samples['a.jar'][1], stop);
  await warned('letter.pdf.lnk', samples['a.lnk'][1], stop);
  await warned('letter.pdf.js', strToU8('alert(1)'), stop);
  await warned('invoice\u202efdp.exe', program, /hidden characters.*really ends in \.exe.*Windows program/);
  await warned('invoice.pdf', strToU8('<!doctype html><script>'), /^The name says PDF document, but the contents are an HTML page\.$/);
  await warned('photo.jpg', pad([1, 2, 3]), /don’t start like one/);
  await warned('photo.png', samples['a.svg'][1], /an SVG image/);
  for (const [name, bytes] of [['setup.exe', program], ['tool', samples['a.so'][1]], ['a.sh', strToU8('echo')], ['notes.txt', strToU8('#!/bin/sh')]]) {
    const { note, tone } = await inspect(bytes, name);
    assert.equal(tone, 'plain', name);
    assert.match(note, /can run code/, name);
  }
  // Nothing is ever called safe.
  for (const id of ['', ...kinds.keys()]) for (const name of ['a', 'a.pdf', 'a.txt', 'a.exe', 'a.zip', 'a.xyz']) assert.doesNotMatch(compareName(name, id).note, /\bsafe\b|undefined/i);
});

test('endings are read as people see them', () => {
  for (const [name, expected] of [['a.JPG', 'jpg'], ['a.tar.gz', 'gz'], ['.env', ''], ['a', ''], ['a.', ''], ['a.b c', ''], ['a.exe ', 'exe'], ['a/b.txt', 'txt'], ['a.b/c', '']]) {
    assert.equal(extension(name), expected, name);
  }
});

const block = exif({
  main: { 0x10f: 'Acme', 0x110: 'Acme X100', 0x131: 'Acme 1.2', 0x13b: 'Dana Whitfield' },
  photo: { 0x9003: '2026:11:14 08:12:33', 0x9011: '+01:00', 0xa431: '0423118' },
  gps: { 1: 'S', 2: [5, [[33, 1], [30, 1], [0, 1]]], 3: 'E', 4: [5, [[151, 1], [15, 1], [0, 1]]] },
});
const xmp = `<x:xmpmeta><rdf:RDF><rdf:Description photoshop:City="Example &amp; Co" xmp:CreatorTool='Editor 3' exif:GPSLatitude="47,37.23N" exif:GPSLongitude="122,20.958W">
  <dc:creator><rdf:Seq><rdf:li>Dana Whitfield</rdf:li><rdf:li>Theo &#x4D;arsh</rdf:li></rdf:Seq></dc:creator>
  <dc:rights><rdf:Alt><rdf:li xml:lang="x-default"><![CDATA[© <Dana>]]></rdf:li></rdf:Alt></dc:rights>
  <mwg-rs:RegionList><rdf:li mwg-rs:Name="Sam Example"/></mwg-rs:RegionList></rdf:Description></rdf:RDF></x:xmpmeta>`;

test('pictures reveal Exif, XMP and IPTC details', async () => {
  for (const [name, file] of [['a.jpg', jpeg({ exif: block })], ['a.png', png({ exif: block })], ['a.webp', webp({ exif: block })], ['a.avif', avif({ exif: block })]]) {
    const report = await inspect(file, name);
    assert.deepEqual(found(report), {
      'Where it was taken': '-33.5, 151.25', 'When': 'November 14, 2026 at 8:12 AM (UTC+01:00)', 'Camera': 'Acme X100, serial 0423118',
      'Author': 'Dana Whitfield', 'Software': 'Acme 1.2',
    }, name);
    assert.equal(more(report).Size, '40 × 30 px', name);
  }
  for (const [name, file] of [['a.jpg', jpeg({ xmp })], ['a.png', png({ xmp })], ['a.webp', webp({ xmp })], ['a.avif', avif({ xmp })]]) {
    assert.deepEqual(found(await inspect(file, name)), {
      'Where it was taken': '47.6205, -122.3493', 'People': 'Sam Example', 'Place': 'Example & Co', 'Author': 'Dana Whitfield; Theo Marsh',
      'Copyright': '© <Dana>', 'Software': 'Editor 3',
    }, name);
  }
  const tag = (id, text) => [0x1c, 2, id, 0, strToU8(text).length, ...strToU8(text)];
  const iptc = new Uint8Array([...tag(80, 'Dana Whitfield'), ...tag(90, 'Zürich'), ...tag(25, 'one'), ...tag(25, 'two')]);
  assert.deepEqual(found(await inspect(jpeg({ iptc }), 'a.jpg')), { Author: 'Dana Whitfield', Place: 'Zürich', Keywords: 'one; two' });
  assert.deepEqual(found(await inspect(png({ text: 'parameters\0a prompt' }), 'a.png')), { parameters: 'a prompt' });

  const none = await inspect(jpeg(), 'a.jpg');
  assert.deepEqual(none.found, []);
  assert.match(none.checked, /^No private details found in the places this tool checks\./);
  for (const file of [jpeg(), png()]) assert.match((await inspect(file.slice(0, 20), 'a')).checked, /^Part of this file is damaged/);
  assert.match((await inspect(pad('GIF89a'), 'a.gif')).checked, /doesn’t look for private details/);
});

test('PNG text is read when packed, but only up to a limit', async () => {
  const chunk = (name, data) => [...new Uint8Array(new Uint32Array([data.length]).buffer).reverse(), ...latin(name), ...data, 0, 0, 0, 0];
  const file = (...parts) => new Uint8Array([...png().subarray(0, 33), ...parts.flat(), ...chunk('IEND', [])]);
  const packed = (text, name = 'zTXt') => chunk(name, [...latin(name === 'zTXt' ? 'Comment\0\0' : 'Comment\0\x01\0en\0\0'), ...zlibSync(strToU8(text))]);
  assert.deepEqual(found(await inspect(file(packed('private note')), 'a.png')), { Comment: 'private note' });
  assert.deepEqual(found(await inspect(file(packed('private ünï', 'iTXt')), 'a.png')), { Comment: 'private ünï' });
  const bomb = await inspect(file(packed('a'.repeat(20_000_000))), 'a.png');
  assert.ok(found(bomb).Comment.length < 600);
  assert.match(bomb.checked, /too large to check/);
});

const core = `<cp:coreProperties><dc:creator>Dana Whitfield</dc:creator><cp:lastModifiedBy>Theo Marsh</cp:lastModifiedBy><dc:title/>
  <dcterms:created xsi:type="dcterms:W3CDTF">2026-12-02T10:15:00Z</dcterms:created></cp:coreProperties>`;

test('Word files reveal people, comments, tracked changes and macros', async () => {
  const body = '<w:document><w:ins w:id="1" w:author="Dana"/><w:del w:author="Sam O&apos;Neil"><w:r/></w:del><w:rPrChange w:author="Dana"></w:rPrChange><w:insideH/><w:delText/></w:document>';
  const report = await inspect(office('word', {
    'docProps/core.xml': core, 'docProps/app.xml': '<Properties><Company>Example &amp; Sons</Company><Application>Writer</Application><Pages>6</Pages></Properties>',
    'docProps/custom.xml': '<Properties><property fmtid="x" pid="2" name="Client"><vt:lpwstr>Acme</vt:lpwstr></property><property name="AppVersion"><vt:lpwstr>1</vt:lpwstr></property></Properties>',
    'word/document.xml': body, 'word/comments.xml': '<w:comments><w:comment w:id="0" w:author="Theo Marsh"><w:p/></w:comment></w:comments>',
    'word/vbaProject.bin': 'x', 'word/embeddings/sheet.xlsx': 'x',
  }), 'quote.docm');
  assert.deepEqual(found(report), {
    'Author': 'Dana Whitfield', 'Last changed by': 'Theo Marsh', 'Company': 'Example & Sons', 'Custom details': 'Client: Acme', 'Software': 'Writer',
    'Embedded files': '1', 'Macros': 'Yes. They can run code when the document is open.', 'Still inside': '1 comment and 3 tracked changes',
    'People in comments and changes': 'Theo Marsh; Dana; Sam O\'Neil',
  });
  assert.equal(more(report).Pages, '6');
  assert.equal(more(report).Created, 'December 2, 2026 at 10:15 AM (UTC)');
  assert.match(report.checked, /inside the document were not checked/);
  // UTF-16 XML, as some converters write it.
  const wide = new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([...core].map(char => char.charCodeAt(0))).buffer)]);
  assert.equal(found(await inspect(office('word', { 'docProps/core.xml': wide }), 'a.docx')).Author, 'Dana Whitfield');
});

test('Excel, PowerPoint and OpenDocument files reveal hidden parts', async () => {
  const sheets = await inspect(office('xl', {
    'xl/workbook.xml': '<workbook><sheets><sheet name="Sales" sheetId="1"/><sheet name="Costs &lt;2026&gt;" state="hidden"/><sheet state="veryHidden" name="Pay"></sheet></sheets></workbook>',
    'xl/comments1.xml': '<comments><authors><author>Theo Marsh</author><author>tc={1}</author></authors><commentList><comment ref="A1"/><comment ref="A2"/></commentList></comments>',
  }), 'a.xlsx');
  assert.deepEqual(found(sheets), { 'Hidden sheets': 'Costs <2026>; Pay', 'Still inside': '2 comments', 'People in comments and changes': 'Theo Marsh' });
  assert.equal(more(sheets).Sheets, '3');
  const note = text => `<p:notes><a:fld type="slidenum"><a:t>1</a:t></a:fld>${text}</p:notes>`;
  const slides = await inspect(office('ppt', {
    'ppt/slides/slide1.xml': '<p:sld xmlns:p="p"><x/>' + ' '.repeat(9000) + '</p:sld>', 'ppt/slides/slide2.xml': '<p:sld show="0"/>',
    'ppt/notesSlides/notesSlide1.xml': note('<a:t>Say this</a:t>'), 'ppt/notesSlides/notesSlide2.xml': note(''),
    'ppt/commentAuthors.xml': '<p:cmAuthorLst><p:cmAuthor id="0" name="Dana"/></p:cmAuthorLst>', 'ppt/comments/comment1.xml': '<p:cmLst><p:cm authorId="0"/></p:cmLst>',
  }), 'a.pptx');
  assert.deepEqual(found(slides), { 'Hidden slides': '1', 'Speaker notes': 'On 1 slide', 'Still inside': '1 comment', 'People in comments and changes': 'Dana' });
  assert.equal(more(slides).Slides, '2');
  const calc = await inspect(open('application/vnd.oasis.opendocument.spreadsheet', {
    'meta.xml': '<office:meta><meta:initial-creator>Dana</meta:initial-creator><dc:creator>Theo</dc:creator><meta:user-defined meta:name="Client">Acme</meta:user-defined></office:meta>',
    'content.xml': `<style:style style:name="ta2"><style:table-properties table:display="false"/></style:style><table:table table:name="Open" table:style-name="ta1"/>
      <table:table table:name="Costs" table:style-name="ta2"><office:annotation><dc:creator>Sam</dc:creator></office:annotation></table:table>`,
    'Basic/Standard/Module1.xml': 'x',
  }), 'a.ods');
  assert.deepEqual(found(calc), {
    'Author': 'Dana', 'Last changed by': 'Theo', 'Custom details': 'Client: Acme', 'Hidden sheets': 'Costs',
    'Macros': 'Yes. They can run code when the document is open.', 'Still inside': '1 comment', 'People in comments and changes': 'Sam',
  });
});

async function samplePdf() {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.setAuthor('Dana Whitfield');
  doc.setTitle('Ünïcode 見積');
  doc.setCreator('Writer');
  doc.setProducer('Maker');
  doc.setCreationDate(new Date(Date.UTC(2026, 11, 2, 10, 15)));
  return doc;
}

test('PDFs reveal their details even inside compressed objects', async () => {
  const doc = await samplePdf();
  await doc.attach(strToU8('secret'), 'costs.csv', { mimeType: 'text/csv' });
  const { context } = doc;
  const note = context.register(context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 1, 1], T: PDFString.of('Theo Marsh'), Contents: PDFString.of('hm') }));
  doc.getPage(0).node.set(PDFName.of('Annots'), context.obj([note]));
  doc.catalog.set(PDFName.of('OpenAction'), context.obj({ S: 'JavaScript', JS: PDFString.of('1') }));
  for (const useObjectStreams of [true, false]) {
    const report = await inspect(await doc.save({ useObjectStreams }), 'a.pdf');
    const { Changed, ...rest } = found(report);
    assert.deepEqual(rest, {
      'Author': 'Dana Whitfield', 'Title': 'Ünïcode 見積', 'Made with': 'Writer; Maker', 'Created': 'December 2, 2026 at 10:15 AM (UTC)',
      'Attachments': 'costs.csv', 'Still inside': '1 comment', 'People in comments': 'Theo Marsh', 'JavaScript': 'Yes. It can run when the PDF is open.',
    });
    assert.equal(more(report).Pages, '1');
  }
});

test('protected PDFs say what could not be read', async () => {
  for (const [userPassword, pattern, author] of [['secret', /needs a password/, undefined], ['', /pages themselves/, 'Dana Whitfield']]) {
    const doc = await samplePdf();
    doc.encrypt({ userPassword, ownerPassword: 'owner' });
    const report = await inspect(await doc.save(), 'a.pdf');
    assert.match(report.checked, pattern);
    assert.equal(found(report).Author, author);
    assert.ok(more(report).Protection);
  }
  // A copy that was cut off has lost the links to its details.
  const whole = await (await samplePdf()).save({ useObjectStreams: false });
  for (const bytes of ['%PDF-1.7\nnothing else', whole.slice(0, -300), whole.slice(0, 200)]) {
    const broken = await inspect(bytes, 'a.pdf');
    assert.equal(broken.id, 'pdf');
    assert.match(broken.checked, /^Part of this file is damaged/);
  }
});

test('ZIP files list what matters and never unpack without limit', async () => {
  const report = await inspect(zipSync({ 'docs/': new Uint8Array(), 'docs/a.txt': strToU8('a'), 'run me.exe': strToU8('x'), 'app.js': strToU8('x') }), 'a.zip');
  assert.equal(more(report)['Files inside'], '3');
  assert.equal(more(report)['Programs inside'], 'run me.exe');

  const bomb = zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': new Uint8Array(60_000_000), 'docProps/core.xml': strToU8(core) });
  const started = performance.now();
  const large = await inspect(bomb, 'a.docx');
  assert.equal(found(large).Author, 'Dana Whitfield');
  assert.match(large.checked, /too large to check/);
  assert.ok(performance.now() - started < 5000);
  assert.equal((await inflate(new Blob([bomb]), 10)).whole, false);

  // Junk before the archive, a comment after it, and a comment that fakes an ending.
  const plain = zipSync({ 'a.txt': strToU8('hello') });
  const shifted = new Uint8Array([...latin('junk'), ...plain]);
  const zip = await openZip(new Blob([shifted]));
  assert.equal(new TextDecoder().decode((await zip.read(zip.entries[0])).bytes), 'hello');
  const commented = new Uint8Array([...plain.subarray(0, -2), 5, 0, ...latin('hello')]);
  assert.equal((await openZip(new Blob([commented]))).entries.length, 1);
  assert.equal(await openZip(new Blob([new Uint8Array(100)])), null);
});

test('damaged files of every kind give a report instead of an error', async () => {
  const doc = await samplePdf();
  const files = { ...samples, 'full.pdf': ['pdf', await doc.save()], 'full.jpg': ['jpeg', jpeg({ exif: block, xmp, iptc: new Uint8Array([0x1c, 2, 80, 0, 1, 65]) })],
    'full.png': ['png', png({ exif: block, xmp, text: 'a\0b' })], 'full.avif': ['avif', avif({ exif: block, xmp })], 'full.docx': ['docx', office('word', { 'docProps/core.xml': core })] };
  let seed = 7;
  const random = limit => (seed = seed * 48271 % 0x7fffffff) % limit;
  for (const [name, [, bytes]] of Object.entries(files)) {
    for (let i = 0; i < 12; i++) {
      const damaged = i < 4 ? bytes.slice(0, random(bytes.length)) : bytes.slice();
      if (i >= 4) for (let j = 0; j < 1 + i; j++) damaged[random(damaged.length)] = random(256);
      const report = await inspect(damaged, name);
      assert.ok(report.type && report.note, name);
    }
  }
  assert.equal((await inspect('', 'a.pdf')).type, 'Empty file');
  const unknown = await inspect(pad([0, 1, 2, 72, 105]), 'a.dat');
  assert.equal(unknown.type, 'Unknown type');
  assert.match(more(unknown)['Starts with'], /^00 01 02 48 69 .*\(\.\.\.Hi\.+\)$/);
});

test('hostile markup is searched in reasonable time', async () => {
  const started = performance.now();
  for (const part of ['<w:ins ', '<dc:creator>', '<![CDATA[', '<property ', '<!--', '&amp', ' creator="', '<a:fld ']) {
    const text = part.repeat(200_000);
    await inspect(office('word', { 'word/document.xml': text, 'docProps/core.xml': text, 'docProps/custom.xml': text }), 'a.docx');
    await inspect(webp({ xmp: text }), 'a.webp');
    await inspect(text, 'a');
  }
  assert.ok(performance.now() - started < 20_000, 'took ' + (performance.now() - started));
});

test('dates keep the clock time they were written with', () => {
  assert.equal(when('2026:11:14 08:12:33'), 'November 14, 2026 at 8:12 AM');
  assert.equal(when('D:20261202101500+05\'30\''), 'December 2, 2026 at 10:15 AM (UTC+05:30)');
  assert.equal(when('D:20261202'), 'December 2, 2026');
  assert.equal(when('2026-12-02T23:59:59.123Z'), 'December 2, 2026 at 11:59 PM (UTC)');
  for (const text of ['', 'yesterday', '2026:13:45 99:99:99', 'D:2026']) assert.equal(when(text), text);
});

test('checksums match a second implementation at every size', async () => {
  const names = { 'SHA-256': 'sha256', 'SHA-1': 'sha1', 'MD5': 'md5' };
  for (const size of [0, 1, 55, 56, 63, 64, 65, 1000, 70_000]) {
    const bytes = Uint8Array.from({ length: size }, (_, i) => i * 31);
    for (const sum of sums) {
      const steps = [];
      assert.equal(await checksum(new Blob([bytes]), sum, share => steps.push(share), 999), createHash(names[sum]).update(bytes).digest('hex'), sum + ' of ' + size);
      assert.equal(steps.at(-1), size ? 1 : undefined);
    }
  }
});

test('pasted checksums are understood in the usual forms', () => {
  const [long, middle, short] = ['a1'.repeat(32), 'b2'.repeat(20), 'c3'.repeat(16)];
  for (const text of [long, long.toUpperCase(), ' ' + long + '\n', 'sha256:' + long, 'SHA-256: ' + long, long + '  file name.iso', long + ' *file.iso', long + '  ' + short + '.iso',
    'SHA256 (a (1).iso) = ' + long, 'SHA2-256(a.iso)= ' + long, long.match(/.{8}/g).join(' '), 'SHA256 ' + long.match(/../g).join(':')]) {
    assert.deepEqual(parseChecksums(text), [long], text);
  }
  assert.deepEqual(parseChecksums('md5 ' + short.match(/.{4}/g).join(' ')), [short]);
  assert.deepEqual(parseChecksums(long + '  a\r\n' + middle + '  b'), [long, middle]);
  for (const text of ['', 'hello', long + '0', long.slice(1), 'z'.repeat(64), 'd4'.repeat(64), 'feed']) assert.deepEqual(parseChecksums(text), [], text);

  const known = { 'SHA-256': long, 'SHA-1': middle, 'MD5': short };
  assert.deepEqual(compareChecksum(long.toUpperCase(), known), { message: 'Match. This is the file that SHA-256 describes.', tone: 'good' });
  assert.match(compareChecksum(short, known).message, /^Match\. This is the file that MD5 describes\./);
  assert.equal(compareChecksum('ff'.repeat(16), known).tone, 'bad');
  assert.match(compareChecksum('ff'.repeat(16), known).message, /^No match\./);
  assert.equal(compareChecksum(long, {}).message, 'Waiting for the checksum.');
  assert.equal(compareChecksum('  ', known).message, '');
  assert.match(compareChecksum('abc', known).message, /doesn’t look like/);
});
