import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PDFDocument } from '@cantoo/pdf-lib';
import { strToU8, zipSync } from 'fflate';
import { exif, jpeg } from '../tests/pictures.mjs';
import { tools } from './tools.mjs';

const file = (name, bytes) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
const hex = (sum, bytes) => createHash(sum).update(bytes).digest('hex');

const photo = jpeg({ exif: exif({
  main: { 0x10f: 'Acme', 0x110: 'X100' },
  photo: { 0x9003: '2026:11:14 08:12:33', 0xa431: '0423118' },
  gps: { 1: 'N', 2: [5, [[47, 1], [37, 1], [138, 10]]], 3: 'W', 4: [5, [[122, 1], [20, 1], [5748, 100]]] },
}) });
const quote = zipSync({
  '[Content_Types].xml': strToU8('<Types/>'),
  'word/document.xml': strToU8('<w:document><w:ins w:author="Theo Marsh"/></w:document>'),
  'docProps/core.xml': strToU8('<cp:coreProperties><dc:creator>&lt;img src=x onerror="document.title=1"&gt;</dc:creator></cp:coreProperties>'),
});
// Only the header of a program. It cannot run.
const disguised = new Uint8Array(200);
disguised.set(strToU8('MZ'));
disguised[60] = 128;
disguised.set(strToU8('PE'), 128);

const text = (page, selector, value) => page.waitForFunction(([selector, value]) => document.querySelector(selector).textContent === value, [selector, value]);
const card = (page, index) => page.locator('#list button').nth(index);
const rows = (page, id) => page.locator(id + ' > div').evaluateAll(nodes => Object.fromEntries(nodes.map(node => [...node.children].map(child => child.textContent))));

async function hand(page, name) {
  await page.locator('#next .open-in:visible > button').click();
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('.open-in span button', { has: page.getByText(name, { exact: true }) }).click()]);
  await tab.getByText('Received from').waitFor();
  return tab;
}

export async function check(page, requests) {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.setAuthor('Dana Whitfield');
  await page.setInputFiles('#files', [
    file('front-door.jpg', photo), file('front-door (1).jpg', photo), file('quote <b>one</b>.docx', quote),
    file('invoice.pdf', disguised), file('a'.repeat(120) + '.pdf', await pdf.save()),
  ]);
  await text(page, '#type', 'JPEG image');
  assert.equal(await page.innerText('#note'), 'The contents match the name.');
  assert.deepEqual(await rows(page, '#found'), {
    'Where it was taken': '47.6205, -122.3493', 'When': 'November 14, 2026 at 8:12 AM', 'Camera': 'Acme X100, serial 0423118',
  });
  assert.equal((await rows(page, '#more')).Size, '40 × 30 px');
  await text(page, '#sha-256', hex('sha256', photo));
  await text(page, '#sha-1', hex('sha1', photo));
  await text(page, '#md5', hex('md5', photo));
  await text(page, '#same', 'Identical to front-door (1).jpg, byte for byte.');
  assert.match(await card(page, 0).innerText(), /3 private details$/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await page.fill('#wanted', hex('sha1', photo).toUpperCase() + '  front-door.jpg');
  await page.getByText(/^Match\. This is the file that SHA-1 describes\./).waitFor();
  await page.fill('#wanted', 'sha256:' + hex('sha256', quote));
  await page.getByText(/^No match\./).waitFor();
  await card(page, 2).click();
  await page.getByText('Match. This is the file that SHA-256 describes.').waitFor();

  // Names and details from files are only ever shown as text.
  assert.deepEqual(await rows(page, '#found'), {
    'Author': '<img src=x onerror="document.title=1">', 'Still inside': '1 tracked change', 'People in comments and changes': 'Theo Marsh',
  });
  assert.equal(await page.locator('#session :is(img, b)').count(), 0);
  assert.equal(await page.locator('.open-in:visible').count(), 0);

  await card(page, 3).click();
  await text(page, '#type', 'Windows program');
  assert.match(await page.innerText('#note'), /^The name says PDF, but the contents are a Windows program\. Don’t open it/);
  assert.match(await card(page, 3).innerText(), /Not what it says$/);
  assert.equal(await page.locator('.open-in:visible').count(), 0);

  await card(page, 4).click();
  await text(page, '#type', 'PDF document');
  assert.equal((await rows(page, '#found')).Author, 'Dana Whitfield');
  const tab = await hand(page, 'PDF');
  await tab.getByText('a'.repeat(120) + '.pdf').first().waitFor();
  await tab.close();
  const comparison = await hand(page, 'PDF Compare');
  await comparison.locator('.slot.filled').waitFor();
  await comparison.close();
  if (tools.some(({ slug }) => slug === 'images')) {
    await card(page, 0).click();
    await (await hand(page, 'Images')).close();
  }

  // A large file can be stopped, restarted, and replaced by another choice.
  const loaded = requests.length;
  await page.evaluate(() => {
    const files = new DataTransfer();
    const block = new Uint8Array(8 * 2 ** 20);
    files.items.add(new File(Array(16).fill(block), 'large.bin'));
    const input = document.querySelector('#files');
    input.files = files.files;
    input.dispatchEvent(new Event('change'));
  });
  await page.locator('#percent', { hasText: /^[1-9]/ }).waitFor();
  await page.click('#stop');
  await text(page, '#sha-256', 'Not calculated');
  await text(page, '#match', 'The checksums were stopped.');
  await page.click('#calculate');
  await page.locator('#percent', { hasText: /^[1-9]/ }).waitFor();
  await card(page, 4).click();
  await page.waitForFunction(() => /^[0-9a-f]{64}$/.test(document.querySelector('#sha-256').textContent));
  await card(page, 5).click();
  await page.locator('#percent', { hasText: /^[1-9]/ }).waitFor();

  await page.click('#clear');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'choose');
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible('#session'), false);
  assert.equal(await page.locator('#session').evaluate(node => node.textContent.match(/front-door|Dana|Acme|[0-9a-f]{32}/)), null);
  assert.equal(await page.inputValue('#wanted'), '');
  for (const url of requests.slice(loaded)) assert.match(url, /\/assets\/[\w.-]+\.(js|css)$/);

  // Another tool can send a file here.
  const from = await page.context().newPage();
  await from.goto(new URL('/json', page.url()).href);
  const [arrived] = await Promise.all([from.waitForEvent('popup'), from.evaluate(() => {
    const tab = window.open('/inspect#receive');
    window.addEventListener('message', event => {
      if (event.source !== tab || event.data?.type !== 'vxcv-ready') return;
      tab.postMessage({ type: 'vxcv-transfer', from: 'json', payload: { files: [new File(['{"a":1}'], 'data.json')] } }, location.origin);
    });
  })]);
  await arrived.getByText('Received from JSON').waitFor();
  await text(arrived, '#type', 'JSON');
  await text(arrived, '#md5', hex('md5', '{"a":1}'));
  await arrived.close();
  await from.close();
}

export async function checkOffline(page) {
  const pdf = await PDFDocument.create();
  pdf.setAuthor('Dana Whitfield');
  await page.setInputFiles('#files', [file('a.pdf', await pdf.save())]);
  await page.locator('#found dd', { hasText: 'Dana Whitfield' }).first().waitFor();
}
