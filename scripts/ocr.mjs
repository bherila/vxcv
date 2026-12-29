import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

async function fixture(page, text) {
  const data = await page.evaluate(text => {
    const canvas = document.createElement('canvas');
    canvas.width = 920;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'black';
    ctx.font = '64px sans-serif';
    ctx.fillText(text, 60, 110);
    return canvas.toDataURL().split(',')[1];
  }, text);
  return { name: 'example-scan.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}

export async function checkOffline(page) {
  await page.setInputFiles('#files', await fixture(page, 'Hello World'));
  await page.waitForSelector('#result:visible');
  assert.equal(await page.inputValue('#result'), 'Hello World');
  await page.click('#clear');
  assert.equal(await page.inputValue('#result'), '');
}

export async function check(page, requests) {
  const first = await fixture(page, 'Hello World');
  const second = await fixture(page, 'Second Page');
  const start = requests.length;
  await page.setInputFiles('#files', [first, second]);
  await page.waitForSelector('#result:visible');
  assert.equal(await page.inputValue('#result'), 'Hello World\n\nSecond Page');
  for (const request of requests.slice(start)) {
    const url = new URL(request);
    assert.equal(url.origin, new URL(page.url()).origin);
    assert.match(url.pathname, /^\/assets\/(ocr-(worker|core)-[\w-]+\.js|eng\.traineddata\.gz)$/);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const edited = 'Edited sample';
  await page.fill('#result', edited);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  assert.equal(readFileSync(await download.path(), 'utf8'), edited);
  await page.click('.open-in > button');
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('.open-in strong', {hasText:'Mask'}).click()]);
  await tab.locator('.arrival strong').waitFor();
  assert.equal(await tab.locator('#text .cm-content').innerText(), edited);
  await tab.close();
  await page.click('#clear');

  await page.setInputFiles('#files', { ...first, buffer: Buffer.from('bad image') });
  await page.getByText('Could not read text.').waitFor();
  await page.setInputFiles('#files', [first, second]);
  await page.click('#cancel');
  await page.getByText('Cancelled.').waitFor();
  await checkOffline(page);
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]));
  assert.doesNotMatch(stored, /example-scan|Hello World|Edited sample/);
}
