import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const feedback = (page, text) => page.waitForFunction(text => document.querySelector('#feedback')?.textContent.includes(text), text);

async function save(page, button) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
  return [download.suggestedFilename(), readFileSync(await download.path())];
}

async function makeText(page, text) {
  await page.click('[data-mode=link]');
  await page.fill('#text', text);
  return (await save(page, '#png'))[1];
}

async function read(page, ...images) {
  await page.click('[data-mode=read]');
  await page.setInputFiles('#file', images.map((buffer, i) => ({ name: 'code-' + i + '.png', mimeType: 'image/png', buffer })));
  await feedback(page, images.length ? 'Found' : '');
}

const rows = page => page.locator('#results dl').evaluateAll(lists => lists.map(list =>
  [...list.children].map(node => node.textContent)));

export async function check(page, requests) {
  const start = requests.length;
  assert.ok(await page.isDisabled('#png'));
  assert.match(await page.innerText('#message'), /Enter a link or text/);

  // The downloads hold what was typed, at whole pixels per module.
  const link = 'https://example.com/ünï?x=1';
  await page.fill('#text', 'https://example.com');
  const [name, png] = await save(page, '#png');
  assert.equal(name, 'qr-code.png');
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const modules = Number((await page.getAttribute('#code', 'viewBox')).split(' ')[2]);
  assert.ok(width === height && width >= 1200 && width % modules === 0);
  const [svgName, svg] = await save(page, '#svg');
  assert.equal(svgName, 'qr-code.svg');
  assert.ok(svg.toString().includes(await page.getAttribute('#dots', 'd')));
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    assert.deepEqual(await page.evaluate(() => [getComputedStyle(document.querySelector('#dots')).fill,
      getComputedStyle(document.querySelector('#frame')).backgroundColor]), ['rgb(0, 0, 0)', 'rgb(255, 255, 255)']);
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.click('#copy');
  await feedback(page, 'Image copied.');
  assert.deepEqual(await page.evaluate(async () => (await navigator.clipboard.read())[0].types), ['image/png']);

  // Text that does not fit says how much to remove.
  await page.fill('#text', 'x'.repeat(2960));
  assert.match(await page.innerText('#message'), /^This is 7 characters too long/);
  assert.ok(await page.isDisabled('#svg'));
  await page.fill('#text', 'example.com/menu');
  assert.match(await page.innerText('#advice'), /https:\/\//);

  await page.click('[data-mode=wifi]');
  await page.fill('#network', 'Kitchen; "2"');
  assert.ok(await page.isDisabled('#png'));
  await page.fill('#password', 'pa:ss\\word');
  await page.check('#hidden');
  const wifi = (await save(page, '#png'))[1];
  await page.selectOption('#security', 'nopass');
  assert.ok(await page.isHidden('#password'));
  const open = (await save(page, '#png'))[1];
  await page.click('[data-mode=contact]');
  await page.fill('#given', 'Ada');
  await page.fill('#family', 'Example');
  await page.fill('#phone', '+1 555 0100');
  const contact = (await save(page, '#png'))[1];
  await read(page, wifi, open, contact);
  await feedback(page, 'Found 3 codes.');
  assert.deepEqual(await rows(page), [
    ['Network name', 'Kitchen; "2"', 'Password', 'pa:ss\\word', 'Security', 'WPA', 'Hidden network', 'Yes'],
    ['Network name', 'Kitchen; "2"', 'Security', 'No password', 'Hidden network', 'Yes'],
    ['Name', 'Ada Example', 'Phone', '+1 555 0100'],
  ]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  // A link shows its real host, and opens only when asked, without a way back.
  const trick = await makeText(page, 'https://bank.example@example.com/menu');
  await page.evaluate(() => {
    window.opened = [];
    window.realOpen = window.open;
    window.open = (...details) => { window.opened.push(details); return null; };
  });
  await read(page, trick);
  assert.equal(await page.innerText('.contents strong'), 'example.com');
  assert.match(await page.innerText('.warning'), /leads to example\.com/);
  assert.deepEqual(await page.evaluate(() => window.opened), []);
  await page.getByRole('button', { name: 'Open website' }).click();
  assert.deepEqual(await page.evaluate(() => window.opened), [['https://bank.example@example.com/menu', '_blank', 'noopener,noreferrer']]);
  await page.getByRole('button', { name: 'Copy address' }).click();
  await feedback(page, 'Copied.');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://bank.example@example.com/menu');

  for (const text of ['javascript:document.title="run"', '<img src=x onerror=alert(1)>', 'exampleapp://pay']) {
    await read(page, await makeText(page, text));
    assert.equal(await page.innerText('.contents'), text);
    assert.equal(await page.getByRole('button', { name: 'Open website' }).count(), 0);
    assert.equal(await page.locator('#results img').count(), 0);
  }

  // Pasted and dropped images work from any mode. Several codes in one image are all found.
  await makeText(page, link);
  const sent = await page.evaluate(async () => {
    const draw = async change => {
      const canvas = new OffscreenCanvas(900, 500);
      const context = canvas.getContext('2d');
      const svg = new XMLSerializer().serializeToString(document.querySelector('#code')).replace('<svg ', '<svg width="400" height="400" ');
      const image = new Image();
      image.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
      await image.decode();
      change(context, image);
      return new File([await canvas.convertToBlob()], 'shot.png', { type: 'image/png' });
    };
    // Light modules on a transparent background, turned a little.
    const file = await draw((context, image) => {
      context.rotate(.2);
      context.filter = 'invert(1)';
      context.drawImage(image, 200, 0, 380, 380);
    });
    const clipboardData = new DataTransfer();
    clipboardData.items.add(file);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    return file.size;
  });
  assert.ok(sent);
  await feedback(page, 'Found one code.');
  assert.equal(await page.innerText('.contents'), link);
  assert.equal(await page.getAttribute('[data-mode=read]', 'aria-pressed'), 'true');

  const pair = [await makeText(page, 'left'), await makeText(page, 'right')].map(image => image.toString('base64'));
  await page.evaluate(async pair => {
    const canvas = new OffscreenCanvas(900, 450);
    const context = canvas.getContext('2d');
    for (const [i, data] of pair.entries()) {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      context.drawImage(image, i * 450, 0, 440, 440);
    }
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([await canvas.convertToBlob()], 'two.png', { type: 'image/png' }));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  }, pair);
  await feedback(page, 'Found 2 codes.');
  assert.deepEqual((await page.locator('.contents').allInnerTexts()).toSorted(), ['left', 'right']);

  await page.setInputFiles('#file', { name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await feedback(page, 'can’t open notes.png');
  assert.equal(await page.locator('#results section').count(), 0);
  const icon = readFileSync('public/icon-512.png');
  await page.setInputFiles('#file', { name: 'icon.png', mimeType: 'image/png', buffer: icon });
  await feedback(page, 'No QR code found.');

  // Clearing drops a pending result and every field.
  await page.setInputFiles('#file', { name: 'code.png', mimeType: 'image/png', buffer: png });
  await page.click('#clear');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#results section').count(), 0);
  assert.equal(await page.innerText('#feedback'), 'Session cleared.');
  assert.deepEqual(await page.locator('#make :is(input, textarea)').evaluateAll(all => all.filter(field => field.value || field.checked).length), 0);

  // Other tools hand over text to encode or an image to read. Results move on the same way.
  const receive = (payload, code) => page.evaluate(({ payload, code }) => {
    const tab = window.realOpen('/qr#receive');
    if (code) payload = { files: [new File([Uint8Array.from(atob(code), letter => letter.charCodeAt(0))], 'code.png', { type: 'image/png' })] };
    window.addEventListener('message', event => {
      if (event.source === tab && event.data?.type === 'vxcv-ready') tab.postMessage({ type: 'vxcv-transfer', from: 'json', payload }, location.origin);
    });
  }, { payload, code });
  const [first] = await Promise.all([page.waitForEvent('popup'), receive({ text: 'handed over' })]);
  await first.waitForSelector('#png:enabled');
  assert.equal(await first.inputValue('#text'), 'handed over');
  await first.close();
  const [second] = await Promise.all([page.waitForEvent('popup'), receive(null, pair[0])]);
  await feedback(second, 'Found one code.');
  assert.equal(await second.innerText('.contents'), 'left');
  await second.click('.open-in > button');
  const [encoder] = await Promise.all([second.waitForEvent('popup'), second.locator('.open-in span button', { hasText: 'Base64' }).click()]);
  await encoder.getByText('Received from QR codes.').waitFor();
  assert.equal(await encoder.inputValue('#source'), 'left');
  await encoder.close();
  await second.close();
  await page.context().clearPermissions();

  assert.ok(requests.slice(start).every(url => new URL(url).origin === new URL(page.url()).origin));
  assert.equal(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).match(/example\.com|Kitchen|handed/)), null);
}

export async function checkOffline(page) {
  await read(page, await makeText(page, 'offline 漢字'));
  assert.equal(await page.innerText('.contents'), 'offline 漢字');
}
