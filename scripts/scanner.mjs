import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';

async function sheet(page) {
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 440;
    const ctx = canvas.getContext('2d');
    ctx.fillRect(0, 0, 600, 440);
    ctx.fillStyle = 'white';
    ctx.beginPath();
    ctx.moveTo(170, 40);
    ctx.lineTo(417, 60);
    ctx.lineTo(450, 400);
    ctx.lineTo(145, 380);
    ctx.fill();
    ctx.fillStyle = '#2244aa';
    ctx.fillRect(220, 120, 120, 28);
    return canvas.toDataURL().split(',')[1];
  });
  return { name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64') };
}

async function download(page) {
  const [result] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  assert.equal(result.suggestedFilename(), 'scan.pdf');
  return PDFDocument.load(readFileSync(await result.path()));
}

export async function check(page) {
  const image = await sheet(page);
  await page.setInputFiles('#files', [image, image]);
  await page.waitForSelector('#keep:enabled');
  assert.ok(await page.isEnabled('#auto'));
  assert.ok(await page.locator('#proof').evaluate(canvas => canvas.height > canvas.width));
  const corner = page.locator('#corners button').first();
  const before = await corner.evaluate(node => node.style.left);
  await corner.press('Shift+ArrowRight');
  assert.notEqual(await corner.evaluate(node => node.style.left), before);
  await page.click('#auto');
  await page.selectOption('#mode', 'gray');
  await page.click('#keep');
  await page.getByText('Review page 2').waitFor();
  await page.click('#rotate');
  await page.waitForSelector('#keep:enabled');
  assert.ok(await page.locator('#proof').evaluate(canvas => canvas.width > canvas.height));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.click('#keep');
  await page.getByText('2 pages added').waitFor();
  const pages = (await download(page)).getPages();
  assert.equal(pages.length, 2);
  assert.ok(pages[0].getWidth() < pages[0].getHeight());
  assert.ok(pages[1].getWidth() > pages[1].getHeight());
  await page.click('#undo');
  assert.equal((await download(page)).getPageCount(), 1);
  await page.click('#clear');
  assert.equal(await page.locator('#pages li').count(), 0);
  await page.setInputFiles('#files', { ...image, buffer: Buffer.from('broken file') });
  await page.getByText('Could not process this image').waitFor();
  await page.setInputFiles('#files', image);
  await page.click('#clear');
  assert.ok(await page.isHidden('#editor'));
}

export async function checkOffline(page) {
  await page.setInputFiles('#capture', await sheet(page));
  await page.click('#keep');
  assert.equal((await download(page)).getPageCount(), 1);
}
