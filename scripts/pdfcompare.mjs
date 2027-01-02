import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { lock } from '../tools/pdf/engine/document.ts';

const file = (name, bytes) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) });

// Lays out paragraphs with a running header and page numbers. No real documents here.
export async function write(paragraphs, { size = 11, width = 612, header = '', turn = 0 } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  let page;
  let y = 0;
  for (const text of paragraphs) {
    let line = '';
    const lines = [];
    for (const word of text.split(' ')) {
      if (line && font.widthOfTextAtSize(line + ' ' + word, size) > width - 144) {
        lines.push(line);
        line = '';
      }
      line += (line ? ' ' : '') + word;
    }
    for (const part of [...lines, line]) {
      if (!page || y < 90) {
        page = doc.addPage([width, 792]);
        page.setRotation(degrees(turn));
        if (header) page.drawText(header, { x: 72, y: 760, size: 8, font });
        y = 700;
      }
      page.drawText(part, { x: 72, y, size, font });
      y -= size * 1.4;
    }
    y -= size * .8;
  }
  const count = doc.getPageCount();
  for (const [i, each] of doc.getPages().entries()) each.drawText(`Page ${i + 1} of ${count}`, { x: 280, y: 36, size: 8, font });
  return doc.save();
}

const filler = Array.from({ length: 12 }, (_, i) => `The ${['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'][i]} delivery covers section ${i + 21} of the plan, and the supplier confirms it in writing before work on the next part begins.`);
const ownership = 'The customer owns the final deliverables once it has paid for them in full. The supplier keeps its earlier tools.';
export const original = [
  'Services Agreement', '1. Fees', '1.1 The customer will pay a fixed fee of $48,000 in four equal installments. Each is due within 30 days of the invoice date.',
  '1.2 The customer will repay reasonable travel costs that it approved in advance.', ...filler,
  '2. Secrets', '2.1 Each party will protect the private information of the other party with the same care that it uses for its own.',
  '3. Ownership', '3.1 ' + ownership, '4. Law', '4.1 This agreement is governed by the laws of the State of Washington.',
];
export const revised = [
  'Services Agreement', '1. Fees', '1.1 The customer will pay a fixed fee of $52,500 in four equal installments. Each is due within 45 days of the invoice date.', ...filler,
  '2. Ownership', '2.1 ' + ownership.replace('final', 'finished'),
  '3. Secrets', '3.1 Each party will protect the private information of the other party with the same care that it uses for its own.',
  '4. Law', '4.1 This agreement is governed by the laws of the State of Washington.', '4.2 Any dispute goes first to mediation in Seattle.',
];

export async function check(page, requests) {
  await page.getByText('Ready.').waitFor();
  const quiet = requests.length;
  const done = () => page.locator('.pc-result').waitFor();
  const headline = () => page.innerText('.pc-headline');
  const one = file('one.pdf', await write(original, { header: 'Draft 1' }));
  const two = file('two.pdf', await write(revised, { header: 'Draft 2', size: 10, width: 560 }));

  // A phone shows one version at a time, and brings up the one with the change.
  await page.setInputFiles('#files', one);
  await page.getByText('one.pdf', { exact: true }).waitFor();
  await page.setInputFiles('#files', two);
  await done();
  assert.equal(await headline(), '7 changes, and 4 renumbered headings or clauses');
  assert.equal(await page.innerText('.pc-position'), '1 of 7');
  const shown = () => page.locator('.pc-views section:visible').getAttribute('aria-label');
  assert.equal(await page.locator('.pc-views section:visible').count(), 1);
  assert.equal(await shown(), 'Revised');
  await page.locator('ol button', { hasText: 'travel costs' }).click();
  assert.equal(await shown(), 'Original');
  assert.match(await page.innerText('.pc-current-text'), /^Removed\s+Page 1\s+1\.2 The customer/);
  await page.click('[data-side="1"]');
  await page.locator('.pc-gap:visible').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await page.setViewportSize({ width: 1400, height: 900 });
  assert.equal(await page.locator('.pc-views section:visible').count(), 2);
  await page.click('[data-zoom=""]');

  // Every change scrolls into view on both sides.
  const visible = () => page.evaluate(() => [...document.querySelectorAll('.pc-pages')].map(view => {
    const mark = view.querySelector('.pc-current, .pc-gap')?.getBoundingClientRect();
    const box = view.getBoundingClientRect();
    return !!mark && mark.top >= box.top && mark.top < box.bottom;
  }));
  const settled = async message => {
    for (let i = 0; i < 50 && (await visible()).includes(false); i++) await page.waitForTimeout(40);
    assert.deepEqual(await visible(), [true, true], message);
  };
  await page.locator('ol button').first().click();
  for (let i = 1; i <= 7; i++) {
    assert.equal(await page.innerText('.pc-position'), i + ' of 7');
    await settled('change ' + i);
    await page.click('[data-step="1"]');
  }
  assert.equal(await page.innerText('.pc-position'), '1 of 7');
  await page.click('[data-step="-1"]');
  assert.match(await page.innerText('ol [aria-current]'), /^Added/);

  // The highlight sits on the changed word.
  await page.locator('ol button', { hasText: '$48,000' }).click();
  await settled('fee');
  await page.waitForFunction(() => document.querySelector('.pc-views canvas'));
  const ink = await page.evaluate(async () => {
    const view = document.querySelector('.pc-pages');
    while (!view.querySelector('.pc-sheet:has(.pc-current) canvas')) await new Promise(requestAnimationFrame);
    const canvas = view.querySelector('.pc-sheet:has(.pc-current) canvas');
    const mark = view.querySelector('.pc-current').getBoundingClientRect();
    const outer = canvas.getBoundingClientRect();
    const scale = canvas.width / outer.width;
    const dark = (x, y, width, height) => canvas.getContext('2d').getImageData((x - outer.left) * scale, (y - outer.top) * scale, width * scale, height * scale).data.filter((value, i) => i % 4 === 0 && value < 140).length;
    return [dark(mark.left, mark.top, mark.width, mark.height), mark.width / outer.width * 612];
  });
  assert.ok(ink[0] > 20, 'ink under the highlight');
  assert.ok(ink[1] > 30 && ink[1] < 52, 'highlight width ' + ink[1]);
  // Zooming in draws the page again with more detail.
  await page.click('[data-zoom="1.5"]');
  await page.waitForFunction(() => document.querySelector('.pc-sheet:has(.pc-current) canvas')?.width > 1180);
  await settled('zoomed');
  await page.click('[data-zoom=""]');
  // A highlight selects its change.
  await page.locator('.pc-pages').first().locator('.pc-removed').first().click();
  assert.match(await page.innerText('ol [aria-current]'), /^Removed/);

  // Scrolling one side brings the other along, unless the visitor turns that off.
  const tops = () => page.evaluate(() => [...document.querySelectorAll('.pc-pages')].map(view => view.scrollTop));
  const wheel = async by => {
    const box = await page.locator('.pc-pages').first().boundingBox();
    await page.mouse.move(box.x + 50, box.y + 50);
    await page.mouse.wheel(0, by);
    await page.waitForTimeout(300);
  };
  await wheel(-5000);
  assert.deepEqual(await tops(), [0, 0]);
  await wheel(700);
  const [, followed] = await tops();
  assert.ok(followed > 300, 'followed to ' + followed);
  await page.uncheck('.pc-bar input');
  await wheel(-5000);
  assert.deepEqual(await tops(), [0, followed]);
  await page.check('.pc-bar input');

  // Filters apply to the list, the steps and the highlights.
  assert.equal(await page.locator('.pc-mark.pc-renumbered').count(), 0);
  await page.click('[data-kind=renumbered]');
  assert.equal(await page.locator('ol button').count(), 11);
  for (const kind of ['changed', 'added', 'removed', 'moved']) await page.click('[data-kind=' + kind + ']');
  assert.equal(await page.locator('ol button').count(), 4);
  assert.equal(await page.locator('.pc-mark.pc-changed').count(), 0);
  await page.click('[data-kind=renumbered]');
  assert.equal(await page.innerText('.pc-position'), 'None shown');
  assert.ok(await page.isDisabled('[data-step="1"]'));
  for (const kind of ['changed', 'added', 'removed', 'moved']) await page.click('[data-kind=' + kind + ']');

  // Swap sides, then replace one file with a locked copy of the other.
  await page.click('#swap');
  await page.waitForFunction(() => document.querySelector('.pc-views p span').textContent.startsWith('two.pdf'));
  await done();
  assert.equal(await headline(), '7 changes, and 4 renumbered headings or clauses');
  await page.click('#clear');
  assert.equal(await page.locator('.pc-sheet, ol li').count(), 0);
  assert.ok(await page.isVisible('#sides'));
  await page.setInputFiles('#files', [one, file('locked.pdf', await lock(one.buffer, { password: 'open sesame' }))]);
  await page.getByText('locked.pdf needs a password').waitFor();
  await page.fill('#password', 'wrong');
  await page.press('#password', 'Enter');
  await page.getByText('That password didn’t work.').waitFor();
  await page.fill('#password', 'open sesame');
  await page.press('#password', 'Enter');
  await done();
  assert.equal(await headline(), 'No text changes found.');
  assert.ok(await page.isHidden('#copy'));

  // Files without text, and files that are not PDFs.
  await page.click('#clear');
  const blank = await PDFDocument.create();
  blank.addPage();
  await page.setInputFiles('#files', [one, file('scan.pdf', await blank.save())]);
  await page.getByText('scan.pdf has no text to compare. It may be a scan.').waitFor();
  assert.ok(await page.isVisible('#sides'));
  await page.click('#clear');
  await page.setInputFiles('#files', { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('plain') });
  await page.getByText('notes.pdf is not a PDF.').waitFor();

  // Two files dropped together.
  await page.evaluate(files => {
    const dataTransfer = new DataTransfer();
    for (const { name, bytes } of files) dataTransfer.items.add(new File([new Uint8Array(bytes)], name, { type: 'application/pdf' }));
    document.querySelector('#sides').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  }, [one, two].map(({ name, buffer }) => ({ name, bytes: [...buffer] })));
  await done();
  assert.deepEqual(requests.slice(quiet).filter(url => !url.startsWith('blob:')), []);
  await page.click('#clear');
  await page.setViewportSize({ width: 360, height: 780 });
}

export async function checkOffline(page) {
  await page.getByText('Ready offline.').waitFor();
  await page.setInputFiles('#files', [file('one.pdf', await write(original)), file('two.pdf', await write(revised))]);
  await page.locator('.pc-result').waitFor();
  assert.match(await page.innerText('.pc-headline'), /^6 changes/);
  await page.locator('.pc-sheet canvas').first().waitFor();
  await page.click('#clear');
}
