import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream } from '@cantoo/pdf-lib';
import { assemble, describe, lock, open } from '../tools/pdf/engine/document.ts';
import { fit, setting } from '../tools/pdf/engine/fit.ts';
import { drawings, pictures } from '../tools/pdf/engine/images.ts';
import { readPhoto } from '../tools/pdf/engine/photo.ts';
import { undoPredictor } from '../tools/pdf/engine/predictor.ts';
import { predict } from '../scripts/pdf.mjs';
import { parsePages } from '../tools/pdf/pages.ts';

const name = PDFName.of;

// Every page carries a secret word in its text, form field, bookmark and tags.
async function fixture(words, { link } = {}) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const { context, catalog } = doc;
  const pages = words.map(word => {
    const page = doc.addPage([300, 400]);
    page.drawText('body-' + word, { x: 20, y: 300, font, size: 12 });
    const field = doc.getForm().createTextField('field');
    field.acroField.setPartialName('field-' + word);
    field.setText('value-' + word);
    field.addToPage(page, { x: 20, y: 100, width: 100, height: 20 });
    return page;
  });
  const outlines = context.nextRef();
  const items = words.map(() => context.nextRef());
  words.forEach((word, i) => context.assign(items[i], context.obj({
    Title: PDFString.of('bookmark-' + word), Parent: outlines, Dest: [pages[i].ref, 'Fit'],
    ...(i ? { Prev: items[i - 1] } : {}), ...(items[i + 1] ? { Next: items[i + 1] } : {}),
  })));
  context.assign(outlines, context.obj({ Type: 'Outlines', First: items[0], Last: items.at(-1), Count: items.length }));
  catalog.set(name('Outlines'), outlines);
  const root = context.nextRef();
  const elements = words.map((word, i) => context.register(context.obj({ Type: 'StructElem', S: 'P', P: root, Pg: pages[i].ref, K: 0, ActualText: PDFString.of('tag-' + word) })));
  context.assign(root, context.obj({ Type: 'StructTreeRoot', K: elements, ParentTree: { Nums: elements.flatMap((ref, i) => [i, [ref]]) } }));
  catalog.set(name('StructTreeRoot'), root);
  if (link) {
    const [from, to] = link;
    const annotation = context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], Dest: [pages[to].ref, 'Fit'] }));
    pages[from].node.addAnnot(annotation);
  }
  return doc.save({ updateFieldAppearances: false });
}

const pdf = (label, bytes, password) => ({ name: label, kind: 'pdf', bytes, password });
const page = (source, index, turn = 0) => ({ source, index, turn });

// All text anywhere in the file, including objects that nothing refers to.
async function everything(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const found = [];
  const visit = value => {
    if (value instanceof PDFString || value instanceof PDFHexString) found.push(value.decodeText());
    else if (value instanceof PDFArray) value.asArray().forEach(visit);
    else if (value instanceof PDFDict) value.values().forEach(visit);
    else if (value instanceof PDFRawStream) {
      visit(value.dict);
      const data = Buffer.from(decodePDFRawStream(value).decode()).toString('latin1');
      found.push(data, ...[...data.matchAll(/<([0-9A-F]+)>/g)].map(match => Buffer.from(match[1], 'hex').toString('latin1')));
    }
  };
  for (const [, value] of doc.context.enumerateIndirectObjects()) visit(value);
  return { doc, text: found.join('\n') };
}
const has = (text, word) => ['body-', 'field-', 'value-', 'bookmark-', 'tag-'].map(kind => text.includes(kind + word));
const all = [true, true, true, true, true];
const none = [false, false, false, false, false];

test('removed pages leave nothing behind in the exported file', async () => {
  const bytes = await fixture(['alpha', 'bravo', 'charlie'], { link: [0, 1] });
  const { bytes: made } = await assemble([pdf('a.pdf', bytes)], [page(0, 2), page(0, 0, 90)]);
  const { doc: result, text } = await everything(made);
  assert.deepEqual(has(text, 'alpha'), all);
  assert.deepEqual(has(text, 'charlie'), all);
  assert.deepEqual(has(text, 'bravo'), none);
  assert.equal(result.getPageCount(), 2);
  assert.deepEqual(result.getPages().map(item => item.getRotation().angle), [0, 90]);
  assert.deepEqual(result.getForm().getFields().map(field => field.getName()), ['field-alpha', 'field-charlie']);
});

test('combining keeps forms and internal links, and copies nothing from other pages', async () => {
  const first = await fixture(['alpha']);
  const second = await fixture(['alpha', 'bravo', 'charlie'], { link: [0, 2] });
  const { bytes: made, notes } = await assemble([pdf('a.pdf', first), pdf('b.pdf', second)], [page(1, 2), page(0, 0), page(1, 0)]);
  const { doc: result, text } = await everything(made);
  assert.deepEqual(notes, ['The bookmarks from b.pdf are not included.']);
  assert.ok(!text.includes('bravo'));
  const form = result.getForm();
  assert.equal(form.getTextField('field-alpha').getText(), 'value-alpha');
  assert.equal(form.getTextField('field-alpha (2)').getText(), 'value-alpha');
  assert.equal(form.getTextField('field-charlie').getText(), 'value-charlie');
  const link = result.getPage(2).node.Annots().asArray().map(ref => result.context.lookup(ref)).find(item => item.get(name('Subtype')) === name('Link'));
  assert.equal(link.get(name('Dest')).get(0), result.getPage(0).ref);
});

test('a photo joins a document that lost pages', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const sources = [{ name: 'dot.png', kind: 'png', bytes: png }, pdf('a.pdf', await fixture(['alpha', 'bravo']))];
  const { bytes: made } = await assemble(sources, [page(0, 0, 90), page(1, 1)]);
  const { doc: result, text } = await everything(made);
  assert.deepEqual(result.getPages().map(item => [item.getWidth(), item.getHeight(), item.getRotation().angle]), [[400, 400, 90], [300, 400, 0]]);
  assert.deepEqual(has(text, 'alpha'), none);
});

test('an unchanged order keeps every page, field and bookmark', async () => {
  const { bytes: made } = await assemble([pdf('a.pdf', await fixture(['alpha', 'bravo']))], [page(0, 0), page(0, 1)]);
  const { text } = await everything(made);
  assert.deepEqual([has(text, 'alpha'), has(text, 'bravo')], [all, all]);
});

test('passwords open files, and copies can keep the password and limits', async () => {
  const locked = await lock(await fixture(['alpha']), { password: 'open-me' });
  await assert.rejects(open(pdf('a.pdf', locked)));
  await assert.rejects(open(pdf('a.pdf', locked, 'wrong')));
  const { bytes: made } = await assemble([pdf('a.pdf', locked, 'open-me')], [page(0, 0)]);
    assert.equal((await open(pdf('a.pdf', made))).getPageCount(), 1);
  const again = await lock(made, { password: 'open-me', limits: { copying: false } });
  await assert.rejects(open(pdf('a.pdf', again)));
  assert.equal((await open(pdf('a.pdf', again, 'open-me'))).getPageCount(), 1);
});

test('signed files are recognized and lose the signature that a change would break', async () => {
  const doc = await PDFDocument.load(await fixture(['alpha']));
  const { context } = doc;
  const signature = context.register(context.obj({ Type: 'Sig', ByteRange: [0, 1, 2, 3], Contents: PDFHexString.of('00') }));
  const fields = doc.catalog.lookup(name('AcroForm'), PDFDict).lookup(name('Fields'), PDFArray);
  fields.push(context.register(context.obj({ FT: 'Sig', T: PDFString.of('Signature'), V: signature })));
  const bytes = await doc.save({ updateFieldAppearances: false });
  assert.equal(describe(await open(pdf('a.pdf', bytes))).signed, true);
  const { bytes: made } = await assemble([pdf('a.pdf', bytes)], [page(0, 0)]);
  assert.equal(describe(await open(pdf('a.pdf', made))).signed, false);
});

test('photos turn upright and drop their other tags', () => {
  const exif = Buffer.from('4578696600004d4d002a000000080001011200030000000100060000' + '00000000' + Buffer.from('GPS-HOME').toString('hex'), 'hex');
  const segment = (marker, data) => Buffer.concat([Buffer.from([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.from('JFIF')), segment(0xe1, exif), segment(0xdb, Buffer.from('table')), Buffer.from([0xff, 0xda, 1, 2, 3])]);
  const { bytes, turn } = readPhoto(jpeg);
  const text = Buffer.from(bytes).toString('latin1');
  assert.equal(turn, 90);
  assert.ok(!text.includes('GPS-HOME') && text.includes('JFIF') && text.includes('table'));
  assert.deepEqual([...bytes.slice(-5)], [0xff, 0xda, 1, 2, 3]);
  assert.equal(readPhoto(Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff)).turn, 0);
});

test('content streams give the drawn size through strings, inline images and nested forms', async () => {
  const stream = 'q (a \\) cm (b) Do) Tj % 9 0 0 9 0 0 cm\nBI /W 1 ID \x00Q EIx Q\n EI [(x) 3] TJ << /K /V >> BDC 2 0 0 3 0 0 cm /Im#31 Do Q';
  assert.deepEqual([...drawings(Buffer.from(stream, 'latin1'))].filter(item => ['cm', 'Do'].includes(item.operator)),
    [{ operator: 'cm', numbers: [2, 0, 0, 3, 0, 0], name: 'V' }, { operator: 'Do', numbers: [], name: 'Im1' }]);

  const doc = await PDFDocument.create();
  const { context } = doc;
  const image = extra => context.register(PDFRawStream.of(context.obj({ Type: 'XObject', Subtype: 'Image', Width: 200, Height: 100, BitsPerComponent: 8, ColorSpace: 'DeviceGray', Filter: 'FlateDecode', ...extra }), new Uint8Array(9000)));
  const photo = image();
  const palette = image({ ColorSpace: ['Indexed', 'DeviceRGB', 1, PDFHexString.of('000000FFFFFF')] });
  const mask = image({ SMask: image() });
  const form = context.register(context.stream('q 2 0 0 2 0 0 cm /Im Do Q', { Type: 'XObject', Subtype: 'Form', Matrix: [36, 0, 0, 18, 0, 0], Resources: { XObject: { Im: photo } } }));
  const item = doc.addPage([300, 300]);
  item.node.set(name('Resources'), context.obj({ XObject: { F: form, P: palette, M: mask } }));
  item.node.set(name('Contents'), context.register(context.stream('/F Do')));
  const { found, left } = pictures(doc);
  assert.deepEqual(found.map(({ ref, dpi, channels }) => [ref, dpi, channels]), [[photo, 200, 1], [mask, 0, 1]]);
  assert.equal(left, 1);
});

test('images stored as row differences come back pixel for pixel', () => {
  for (const channels of [1, 3]) for (const [predictor, filters] of [[2], [10, [0]], [11, [1]], [12, [2]], [13, [3]], [14, [4]], [15, [4, 3, 2, 1, 0]]]) {
    const pixels = crypto.getRandomValues(new Uint8Array(37 * 23 * channels));
    const rows = predict(pixels, 37, channels, predictor, filters);
    assert.deepEqual(undoPredictor(rows.slice(), predictor, 37, 23, channels), pixels, `${predictor} with ${channels} channels`);
    assert.equal(undoPredictor(rows.slice(1), predictor, 37, 23, channels), null);
  }
  const wrong = predict(new Uint8Array(100), 10, 1, 15);
  wrong[0] = 5;
  assert.equal(undoPredictor(wrong, 15, 10, 10, 1), null);
});

test('row differences are used only when their settings match the image', async () => {
  const doc = await PDFDocument.create();
  const { context } = doc;
  doc.addPage();
  const data = crypto.getRandomValues(new Uint8Array(10000));
  const add = DecodeParms => context.register(context.flateStream(data, {
    Type: 'XObject', Subtype: 'Image', Width: 100, Height: 100, BitsPerComponent: 8, ColorSpace: 'DeviceGray', ...DecodeParms && { DecodeParms } }));
  const good = [add(), add([null]), add({ Predictor: 1 }), add({ Predictor: 2, Columns: 100 }), add([{ Predictor: 15, Columns: 100 }])];
  const bad = [{ Predictor: 15 }, { Predictor: 15, Columns: 99 }, { Predictor: 15, Columns: 100, Colors: 3 },
    { Predictor: 2, Columns: 100, BitsPerComponent: 4 }, { Predictor: 7, Columns: 100 }, [{ Predictor: 15, Columns: 100 }, null]].map(add);
  const { found, left } = pictures(doc);
  assert.deepEqual(found.map(picture => [picture.ref, picture.predictor]), good.map((ref, i) => [ref, [1, 1, 1, 2, 15][i]]));
  assert.equal(left, bad.length);
});

test('fitting corrects bad estimates and stops at the lowest quality', async () => {
  const run = async (limit, actual, estimate) => {
    const built = [];
    const sizes = new Map();
    const level = await fit(limit, {
      predict: async k => sizes.get(k) ?? estimate(k),
      build: async k => {
        built.push(k);
        sizes.set(k, actual(k));
        return actual(k);
      },
    });
    return { level, size: actual(level), built };
  };
  const size = k => 1 + 9 * k;
  const good = await run(5, size, size);
  assert.ok(good.size <= 5 && good.size > 4.7 && good.built.length === 1);
  const low = await run(5, size, k => size(k) * 0.7);
  assert.ok(low.size <= 5 && low.size > 4 && low.built.length <= 3, JSON.stringify(low));
  assert.equal((await run(0.5, size, size)).level, 0);
  assert.equal((await run(50, size, size)).level, 1);
  assert.deepEqual([setting(1, 200).dpi, setting(0, 200).dpi, setting(1, 1200).dpi, setting(1, 40).dpi], [200, 96, 300, 96]);
});

test('page ranges select existing pages', () => {
  assert.deepEqual(parsePages('1, 3-5,9', 6), [0, 2, 3, 4]);
  assert.deepEqual(parsePages('5-4', 6), [3, 4]);
  for (const bad of ['', 'a', '1-', '0', '7']) assert.equal(parsePages(bad, 6), null);
});

test('the PDF tool depends only on its own folder and packages', () => {
  const root = 'tools/pdf/';
  for (const file of readdirSync(root, { recursive: true }).filter(file => /\.(ts|css|mjs)$/.test(file))) {
    const depth = file.split('/').length - 1;
    for (const [, target] of readFileSync(root + file, 'utf8').matchAll(/(?:from|import|url)\s*\(?\s*['"](\.[^'"]*)['"]/g)) {
      assert.ok(target.split('../').length - 1 <= depth, file + ' imports ' + target);
    }
  }
});
