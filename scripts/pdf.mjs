import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFArray, PDFDocument, PDFName, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';
import { getDocument, PermissionFlag } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { lock } from '../tools/pdf/engine/document.ts';

const file = (name, bytes, mimeType = 'application/pdf') => ({ name, mimeType, buffer: Buffer.from(bytes) });

// Store pixels the way PNG (each row picks its own filter) and TIFF do.
export function predict(pixels, width, channels, predictor, filters = [0, 1, 2, 3, 4]) {
  const row = width * channels;
  const rows = [];
  for (let y = 0; y * row < pixels.length; y++) {
    const filter = predictor === 2 ? 1 : filters[y % filters.length];
    if (predictor !== 2) rows.push(filter);
    for (let x = 0; x < row; x++) {
      const at = (dx, dy) => x < dx * channels || y < dy ? 0 : pixels[(y - dy) * row + x - dx * channels];
      const [left, up, corner] = [at(1, 0), at(0, 1), at(1, 1)];
      const near = [left, up, corner].map((value, i) => [Math.abs(left + up - corner - value), i, value]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0][2];
      rows.push((pixels[y * row + x] - [0, left, up, (left + up) >> 1, near][filter]) & 255);
    }
  }
  return new Uint8Array(rows);
}

// The same picture three times: as plain pixels, PNG rows and TIFF rows.
async function lossless() {
  const [width, height] = [600, 800];
  const pixels = new Uint8Array(width * height * 3);
  for (let i = 0, y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    pixels[i++] = (x * 255 / width) ^ (y % 40 < 3 ? 60 : 0);
    pixels[i++] = 128 + 90 * Math.sin(x / 23) * Math.cos(y / 31);
    pixels[i++] = y * 255 / height;
  }
  const doc = await PDFDocument.create();
  const { context } = doc;
  for (const predictor of [1, 15, 2]) {
    const page = doc.addPage([288, 384]);
    const image = context.register(context.flateStream(predictor === 1 ? pixels : predict(pixels, width, 3, predictor), {
      Type: 'XObject', Subtype: 'Image', Width: width, Height: height, BitsPerComponent: 8, ColorSpace: 'DeviceRGB',
      ...predictor > 1 && { DecodeParms: { Predictor: predictor, Columns: width, Colors: 3 } },
    }));
    page.node.setXObject(PDFName.of('Scan'), image);
    page.node.set(PDFName.of('Contents'), context.register(context.stream('q 288 0 0 384 0 0 cm /Scan Do Q')));
  }
  return Buffer.from(await doc.save());
}

// A synthetic scan: grainy paper with small print. No real documents here.
async function scans(browser, count, width = 1275, height = 1650) {
  const page = await browser.newPage();
  const pages = await page.evaluate(async ([count, width, height]) => {
    const list = [];
    for (let n = 0; n < count; n++) {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      context.fillStyle = '#f7f5ef';
      context.fillRect(0, 0, width, height);
      context.fillStyle = '#222';
      context.font = '16px serif';
      for (let y = 100; y < height - 100; y += 26) context.fillText(`${n + 1}.${y} Notice under section ${y % 37}(b) runs ${y % 29} days from delivery. `.repeat(3), 100, y);
      const image = context.getImageData(0, 0, width, height);
      let seed = n + 1;
      for (let i = 0; i < image.data.length; i += 4) {
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        const grain = ((seed >> 16) & 31) - 16;
        for (let j = 0; j < 3; j++) image.data[i + j] += grain;
      }
      context.putImageData(image, 0, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: .8 })).arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      list.push(btoa(text));
    }
    return list;
  }, [count, width, height]);
  await page.close();
  return pages.map(text => Buffer.from(text, 'base64'));
}

async function scanned(images) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [i, image] of images.entries()) {
    const page = doc.addPage([612, 792]);
    page.drawText('Hidden text ' + (i + 1), { x: 50, y: 700, size: 12, font, opacity: 0 });
    page.drawImage(await doc.embedJpg(image), { x: 0, y: 0, width: 612, height: 792 });
    // Nothing may follow these when the file is opened, drawn or saved.
    const { context } = doc;
    const link = action => context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 50, 200, 70], A: action }));
    page.node.set(PDFName.of('Annots'), context.obj([link({ S: 'URI', URI: PDFString.of('https://tracker.invalid/page') }),
      link({ S: 'GoToR', F: PDFString.of('https://tracker.invalid/other.pdf'), D: [0, 'Fit'] })]));
  }
  doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj({ S: 'JavaScript', JS: PDFString.of('app.launchURL("https://tracker.invalid/script")') }));
  const field = doc.getForm().createTextField('tenant');
  field.setText('Ada');
  field.addToPage(doc.getPage(0), { x: 50, y: 100, width: 100, height: 20 });
  return Buffer.from(await doc.save());
}

async function written(label, count) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  for (let n = 1; n <= count; n++) doc.addPage([400, 500]).drawText(label + ' ' + n, { x: 40, y: 440, size: 14, font });
  return Buffer.from(await doc.save());
}

async function read(bytes, password) {
  const doc = await getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const notes = await page.getAnnotations();
    pages.push({ text: (await page.getTextContent()).items.map(item => item.str).join(''), turn: page.rotate,
      links: notes.filter(note => note.subtype === 'Link').map(note => note.unsafeUrl ?? note.url), values: notes.filter(note => note.fieldName).map(note => note.fieldValue) });
  }
  await doc.loadingTask.destroy();
  return pages;
}

export async function checkOfflinePdf(page) {
  const scan = await scanned(await scans(page.context().browser(), 1));
  await page.setInputFiles('#files', file('sample.pdf', scan));
  await page.getByText('Keep your original').waitFor();
  await page.fill('#limit', '0.1');
  await page.press('#limit', 'Enter');
  await page.locator('#after-label', { hasText: 'dpi' }).waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const small = readFileSync(await download.path());
  assert.ok(small.length < scan.length);
  assert.deepEqual(await read(small), await read(scan));
  await page.click('#show-pages');
  await page.click('#start-extract');
  await page.locator('#extract-preview').waitFor();
  assert.equal(await page.inputValue('#extract-preview'), 'Hidden text 1');
  await page.selectOption('#extract-format', 'images');
  await page.click('#start-extract');
  const [picture] = await Promise.all([page.waitForEvent('download'), page.click('#save-images')]);
  const png = readFileSync(await picture.path());
  assert.equal(picture.suggestedFilename(), 'sample-page-1-image-1.png');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1275, 1650]);
  await page.click('#clear');
}

export async function checkPdf(page, requests) {
  const time = {};
  const browser = page.context().browser();
  await page.getByText('Ready.').waitFor();
  const quiet = requests.length;
  const open = files => page.setInputFiles('#files', files);
  const save = async button => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
    return [download.suggestedFilename(), readFileSync(await download.path())];
  };
  const headline = pattern => page.waitForFunction(source => new RegExp(source).test(document.querySelector('#headline').textContent), pattern.source);
  const verdict = () => page.innerText('#verdict');
  const limitTo = async value => {
    await page.fill('#limit', value);
    await page.press('#limit', 'Enter');
  };
  const labels = () => page.locator('#cards small').allInnerTexts();

  const images = await scans(browser, 5);
  const scan = await scanned(images);
  const megabytes = scan.length / 1e6;

  // Compress to a limit, then check what the copy kept.
  await open(file('scan.pdf', scan));
  await headline(/^Keep your original$/);
  const started = Date.now();
  await limitTo((megabytes * .4).toFixed(2));
  await headline(/MB|KB/);
  time.compress = Date.now() - started;
  assert.match(await verdict(), /^Fits, with/);
  await page.locator('#after-label', { hasText: 'dpi' }).waitFor();
  const [name, small] = await save('#download');
  assert.equal(name, 'scan-compressed.pdf');
  assert.ok(small.length <= Number(await page.inputValue('#limit')) * 1e6 && small.length > scan.length * .3, `${small.length} of ${scan.length}`);
  const [before, after] = await Promise.all([read(scan), read(small)]);
  assert.deepEqual(after, before);
  assert.deepEqual([after.length, after[0].text, after[0].links[0], after[0].values], [5, 'Hidden text 1', 'https://tracker.invalid/page', ['Ada']]);

  // Going up in quality starts from the original, not from the smaller copy.
  await page.locator('#options label', { hasText: 'Smallest' }).click();
  await headline(/^(?!$)/);
  const lowest = await page.innerText('#headline');
  await page.locator('#options label', { hasText: 'Best fit' }).click();
  await page.waitForFunction(old => !['', old].includes(document.querySelector('#headline').textContent), lowest);
  assert.equal((await save('#download'))[1].length, small.length);

  // The two sides of the preview differ, and both show the page.
  await page.click('[data-zoom="2"]');
  await page.locator('#canvas').press('ArrowDown');
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#canvas');
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const dark = [0, 0];
    for (let i = 0; i < data.length; i += 4) if (data[i] < 100 && data[i + 2] < 100) dark[(i / 4) % canvas.width < canvas.width / 2 ? 0 : 1]++;
    return dark.every(count => count > 200);
  });

  // A limit that cannot be met, then cancel and a successful retry.
  await limitTo('0.1');
  await page.getByText('over your limit, even at the smallest size').waitFor();
  assert.ok(await page.isVisible('#to-split'));
  await limitTo((megabytes * .5).toFixed(2));
  await page.click('#cancel');
  assert.equal(await page.innerText('#headline'), 'Cancelled');
  await page.click('#retry');
  await headline(/MB|KB/);
  assert.match(await verdict(), /^Fits/);
  await limitTo('50');
  await headline(/^Keep your original$/);
  assert.ok(await page.isHidden('#download'));
  await page.click('#clear');

  // A small text document gains nothing.
  await open(file('text.pdf', await written('Text', 2)));
  await headline(/^Keep your original$/);
  await limitTo('0.001');
  await page.getByText('over your limit').waitFor();
  assert.equal(await page.innerText('#headline'), 'Keep your original');
  assert.match(await verdict(), /already compact/);
  await page.click('#clear');

  // Lossless images give the same JPEG however their rows were stored.
  const rows = await lossless();
  await open(file('rows.pdf', rows));
  await page.locator('#outcome', { hasText: /./ }).waitFor();
  await limitTo((rows.length * .3 / 1e6).toFixed(3));
  await page.locator('#after-label', { hasText: 'dpi' }).waitFor();
  assert.match(await page.innerText('#changes'), /^3 images .*fields stay\.$/);
  const jpegs = (await PDFDocument.load((await save('#download'))[1])).context.enumerateIndirectObjects()
    .filter(([, item]) => item.dict?.get(PDFName.of('Filter')) === PDFName.of('DCTDecode')).map(([, item]) => Buffer.from(item.contents));
  assert.equal(jpegs.length, 3);
  for (const jpeg of jpegs) assert.ok(jpeg.equals(jpegs[0]));
  await page.click('#clear');

  // Passwords: a wrong one, the right one, and copies with and without it.
  const secret = Buffer.from(await lock(await written('Secret', 2), { password: 'open-me' }));
  await open(file('locked.pdf', secret));
  await page.fill('#password', 'nope');
  await page.press('#password', 'Enter');
  await page.getByText('That password didn’t work').waitFor();
  await page.fill('#password', 'open-me');
  await page.press('#password', 'Enter');
  await page.locator('#show-pages').waitFor();
  await page.click('#show-pages');
  assert.ok(await page.isDisabled('#start-extract'));
  const [, kept] = await save('#combine');
  await assert.rejects(read(kept));
  assert.equal((await read(kept, 'open-me'))[1].text, 'Secret 2');
  const other = await lock(await written('Other', 1), { password: 'different' });
  await open(file('other.pdf', other));
  await page.fill('#password', 'different');
  await page.press('#password', 'Enter');
  await page.getByText('These files use different passwords').waitFor();
  assert.equal((await labels()).length, 2);
  await page.uncheck('#keep-password');
  assert.equal((await read((await save('#combine'))[1]))[1].text, 'Secret 2');
  await page.click('#clear');
  assert.equal(await page.inputValue('#password'), '');

  assert.equal(await page.textContent('#question-title'), '');
  assert.equal(await page.locator('#canvas').evaluate(canvas => canvas.width), 0);

  // Keep restrictions from both sources, including low-resolution printing.
  await open([
    file('a.pdf', await lock(await written('A', 1), { password: '', limits: { copying: false } })),
    file('b.pdf', await lock(await written('B', 1), { password: '', limits: { annotating: false, highQualityPrinting: false } })),
  ]);
  const restricted = await getDocument({ data: new Uint8Array((await save('#combine'))[1]), verbosity: 0 }).promise;
  const flags = await restricted.getPermissions();
  assert.ok(flags.has(PermissionFlag.PRINT));
  for (const key of ['COPY', 'MODIFY_ANNOTATIONS', 'PRINT_HIGH_QUALITY']) assert.ok(!flags.has(PermissionFlag[key]), key);
  await restricted.loadingTask.destroy();
  assert.ok(await page.isDisabled('#start-extract'));
  assert.match(await page.innerText('#extract-status'), /allow copying/);
  await page.click('#clear');

  // Combine, reorder with the keyboard, rotate, remove, undo and export.
  await open([file('one.pdf', await written('One', 3)), file('two.pdf', await written('Two', 2)), file('photo.jpg', images[0], 'image/jpeg')]);
  await page.locator('#cards li').nth(5).waitFor();
  assert.deepEqual(await labels(), ['one p1', 'one p2', 'one p3', 'two p1', 'two p2', 'photo.jpg']);
  await page.locator('#cards button').nth(4).focus();
  await page.keyboard.press('Enter');
  for (let i = 0; i < 2; i++) await page.click('#earlier');
  assert.equal(await page.evaluate(() => document.querySelectorAll('#cards [aria-pressed=true]').length), 1);
  await page.click('#rotate');
  await page.fill('#range', 'bad');
  await page.press('#range', 'Enter');
  assert.ok(await page.isDisabled('#remove'));
  assert.ok(await page.isDisabled('#extract'));
  assert.ok(await page.isDisabled('#start-extract'));
  await page.fill('#range', '1, 4');
  await page.press('#range', 'Enter');
  await page.click('#remove');
  await page.click('#undo');
  assert.deepEqual(await labels(), ['one p1', 'one p2', 'two p2', 'one p3', 'two p1', 'photo.jpg']);
  await page.fill('#range', '1');
  await page.press('#range', 'Enter');
  await page.click('#remove');
  await page.locator('#cards').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.querySelectorAll('#cards canvas')].every(canvas => canvas.width > 1));
  const [combinedName, combined] = await save('#combine');
  assert.equal(combinedName, 'one-combined.pdf');
  assert.deepEqual((await read(combined)).map(item => [item.text, item.turn]), [['One 2', 0], ['Two 2', 90], ['One 3', 0], ['Two 1', 0], ['', 0]]);
  await page.fill('#range', '2-3');
  await page.press('#range', 'Enter');
  assert.deepEqual((await read((await save('#extract'))[1])).map(item => item.text), ['Two 2', 'One 3']);
  // Both extraction formats honor selected pages, edits and rotations.
  await page.click('#start-extract');
  assert.equal((await save('#save-text'))[1].toString(), 'Two 2\n\nOne 3');
  await page.selectOption('#extract-format', 'pages');
  assert.equal(await page.inputValue('#extract-preview'), '');
  await page.click('#start-extract');
  const exported = unzipSync((await save('#save-images'))[1]);
  assert.deepEqual(Object.keys(exported), ['page-2.png', 'page-3.png']);
  const dimensions = bytes => [Buffer.from(bytes).readUInt32BE(16), Buffer.from(bytes).readUInt32BE(20)];
  assert.deepEqual(dimensions(exported['page-2.png']), [1000, 800]);
  assert.deepEqual(dimensions(exported['page-3.png']), [800, 1000]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.fill('#every', '2');
  const [zipName, zip] = await save('#divide');
  assert.equal(zipName, 'one-split.zip');
  const parts = unzipSync(new Uint8Array(zip));
  assert.deepEqual(Object.keys(parts), ['one-1-2.pdf', 'one-3-4.pdf', 'one-5.pdf']);
  assert.deepEqual((await read(parts['one-3-4.pdf'])).map(item => item.text), ['One 3', 'Two 1']);
  // Adding files after edits must leave Reset available.
  await open(file('third.pdf', await written('Three', 1)));
  await page.locator('#cards li').nth(5).waitFor();
  await page.click('#reset');
  assert.deepEqual(await labels(), ['one p1', 'one p2', 'one p3', 'two p1', 'two p2', 'photo.jpg', 'third p1']);
  // The combined file can be compressed in the same session.
  await page.click('#show-compress');
  await headline(/KB|MB|Keep/);
  await page.click('#clear');

  // A signed file asks first, and a restricted one stays whole.
  const signed = await PDFDocument.create();
  signed.addPage();
  signed.getForm().acroForm.dict.set(PDFName.of('SigFlags'), signed.context.obj(3));
  const signature = signed.context.register(signed.context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 1, 2, 3], Contents: PDFString.of('x') }));
  signed.getForm().acroForm.addField(signed.context.register(signed.context.obj({ FT: 'Sig', T: PDFString.of('Signature'), V: signature })));
  const signedFile = file('signed.pdf', await signed.save());
  await open(signedFile);
  await page.getByText('signed.pdf is signed').waitFor();
  await page.click('#decline');
  await page.locator('#choose').waitFor();
  await open(signedFile);
  await page.click('#accept');
  await page.click('#show-pages');
  assert.doesNotMatch(Buffer.from((await save('#combine'))[1]).toString('latin1'), /ByteRange/);
  await page.click('#clear');
  await open([file('fixed.pdf', await lock(await written('Fixed', 2), { password: '', limits: { modifying: false, documentAssembly: false } })), file('more.pdf', await written('More', 1))]);
  await page.getByText('doesn’t allow changes to its pages').waitFor();
  await page.click('#show-pages');
  assert.ok(await page.isDisabled('#combine'));
  await page.click('#clear');

  // Files that cannot be opened leave the page usable.
  await open([file('broken.pdf', Buffer.from('%PDF-1.7 broken')), file('notes.txt', Buffer.from('hello'), 'text/plain')]);
  await page.getByText('Could not open broken.pdf').waitFor();
  assert.match(await page.innerText('#feedback'), /notes\.txt is not a PDF, JPEG or PNG/);
  assert.ok(await page.isVisible('#choose'));

  const stored = await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, (await indexedDB.databases()).length, await caches.keys(), location.href]));
  assert.doesNotMatch(stored, /scan|locked|photo|one\b|open-me/);
  assert.deepEqual(requests.slice(quiet).filter(url => !url.startsWith('blob:')), []);
  console.log(`  ${megabytes.toFixed(1)} MB scan compressed to ${(small.length / 1e6).toFixed(1)} MB in ${time.compress} ms`);
}
