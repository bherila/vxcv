import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export async function check(page) {
  const source = page.locator('#source .cm-content');
  const result = page.locator('#result .cm-content');
  const row = index => page.locator('#steps li').nth(index);
  const lines = () => result.locator('.cm-line').allTextContents();
  const shows = value => page.waitForFunction(value =>
    [...document.querySelector('#result').shadowRoot.querySelectorAll('.cm-line')].map(line => line.textContent).join('\n') === value, value);
  const says = value => page.waitForFunction(value => document.querySelector('#feedback').textContent === value, value);
  const add = name => page.locator('#add').getByRole('button', { name, exact: true }).click();
  const focused = () => page.evaluate(() => document.activeElement.ariaLabel ?? document.activeElement.textContent);
  const titles = () => page.locator('#steps strong').allTextContents();
  const saved = async click => {
    const [download] = await Promise.all([page.waitForEvent('download'), click()]);
    return [download.suggestedFilename(), readFileSync(await download.path(), 'utf8')];
  };
  const save = () => saved(() => page.click('#download'));
  const open = (name, data) => page.setInputFiles('#file', { name, mimeType: 'text/plain', buffer: Buffer.from(data) });
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);

  if (await page.isVisible('#jump-steps')) {
    await page.locator('#jump-steps').press('Enter');
    await page.waitForSelector('#steps-label:focus');
    await page.locator('#jump-result').press('Enter');
    await page.waitForSelector('#result:focus-within');
  }
  await page.click('#copy');
  await says('The result is empty. Add text or change a step.');
  assert.deepEqual(await titles(), ['1. Trim spaces', '2. Remove empty lines']);
  await source.fill('  b 10\nb 2 \n\nB 2\nb 2');
  await shows('b 10\nb 2\nB 2\nb 2');
  assert.deepEqual(await page.locator('#steps .note').allTextContents(), ['2 lines changed', '1 line removed']);
  assert.equal(await page.innerText('#source-size'), '5 lines · 8 words · 20 characters');
  assert.equal(await page.innerText('#result-size'), '4 lines · 8 words · 16 characters');

  await add('Remove duplicate lines');
  assert.equal(await focused(), await page.evaluate(() => document.querySelector('#steps input').ariaLabel ?? ''));
  await page.keyboard.press('Space');
  await add('Sort');
  await shows('b 2\nb 10');
  await row(3).locator('select').selectOption('down');
  await shows('b 10\nb 2');

  // Moving keeps focus on the step, even where a button turns off.
  await row(1).getByRole('button', { name: /up$/ }).focus();
  await page.keyboard.press('Enter');
  await says('Remove empty lines is now step 1 of 4.');
  assert.equal(await focused(), 'Move step 1, Remove empty lines, down');
  await page.keyboard.press('Enter');
  assert.equal(await focused(), 'Move step 2, Remove empty lines, down');
  assert.deepEqual(await titles(), ['1. Trim spaces', '2. Remove empty lines', '3. Remove duplicate lines', '4. Sort']);
  await row(3).getByRole('button', { name: /^Remove/ }).press('Enter');
  assert.equal(await focused(), 'Remove step 3, Remove duplicate lines');
  await says('Removed Sort.');
  for (let left = 3; left; left--) await row(0).getByRole('button', { name: /^Remove/ }).click();
  assert.equal(await focused(), 'Trim spaces');
  assert.ok(await page.isVisible('#no-steps'));
  await shows('  b 10\nb 2 \n\nB 2\nb 2');

  // Copy and Download wait for the newest result, never the one on screen.
  await source.fill('one,two');
  await add('Upper case');
  await page.click('#copy');
  await says('Copied.');
  assert.equal(await clipboard(), 'ONE,TWO');
  await add('Keep one column');
  await row(1).locator('input[type=number]').fill('2');
  assert.deepEqual(await save(), ['result.txt', 'TWO']);
  await row(1).locator('select').selectOption('other');
  await page.keyboard.type('E,');
  assert.equal((await save())[1], 'TWO');
  await row(1).locator('input[type=number]').fill('');
  await page.click('#copy');
  await says('Copied. 1 step was skipped.');
  assert.equal(await clipboard(), 'ONE,TWO');
  assert.equal(await row(1).locator('.note').innerText(), 'Skipped. Enter a column number from 1 up.');
  await row(1).getByRole('button', { name: /^Remove/ }).click();
  await row(0).getByRole('button', { name: /^Remove/ }).click();

  // A runaway pattern is replaced by the next change, or stopped after a while.
  await source.fill('a'.repeat(40) + '!');
  await add('Find and replace');
  assert.equal(await page.evaluate(() => document.activeElement.parentNode.textContent), 'Find');
  await page.keyboard.type('(a+)+$');
  await row(0).getByLabel('Regular expression').check();
  await says('Working on step 1…');
  await row(0).getByLabel('Find', { exact: true }).fill('(a+)');
  await row(0).getByLabel('Replace with').fill('<$1>');
  await shows('<' + 'a'.repeat(40) + '>!');
  await row(0).getByLabel('Find', { exact: true }).fill('(a*)*$');
  await page.click('#copy');
  await page.waitForFunction(() => document.querySelector('#feedback').textContent.startsWith('This step took too long'), null, { timeout: 15000 });
  assert.equal(await clipboard(), 'ONE,TWO');
  await row(0).getByLabel('Find', { exact: true }).fill('(a');
  await row(0).locator('.skipped').waitFor();
  assert.equal(await row(0).locator('.note').innerText(), 'Skipped. Check the pattern: unterminated group.');
  await row(0).getByRole('button', { name: /^Remove/ }).click();

  // Files keep their line endings. Other encodings are refused.
  await open('list.csv', 'b\r\na\r\n');
  await shows('b\na\n');
  await add('Reverse order');
  assert.deepEqual(await save(), ['list-result.csv', 'a\r\nb\r\n']);
  await open('old.txt', Buffer.from([0x63, 0xe9]));
  await says('This file is not UTF-8 text. Save it as UTF-8 and open it again.');
  assert.deepEqual(await lines(), ['a', 'b', '']);

  // Clearing also discards a file that is still being read.
  await page.evaluate(() => {
    const file = new File(['stale'], 'old.log');
    let complete;
    file.arrayBuffer = () => new Promise(resolve => { complete = resolve; });
    const files = new DataTransfer();
    files.items.add(file);
    const input = document.querySelector('#file');
    input.files = files.files;
    input.dispatchEvent(new Event('change'));
    document.querySelector('#clear').click();
    complete(new TextEncoder().encode('stale').buffer);
  });
  await page.waitForFunction(() => document.querySelector('#source-size').textContent.startsWith('0 lines'));
  await source.locator('.cm-placeholder').waitFor();
  await page.click('#download');
  await says('The result is empty. Add text or change a step.');

  // The page keeps answering while a long list is sorted.
  await page.evaluate(() => {
    let last = 0;
    // Handing a file to the page takes the test itself a while, so count from there.
    document.querySelector('#file').addEventListener('change', () => {
      window.longest = 0;
      last = performance.now();
    }, { capture: true, once: true });
    window.watching = setInterval(() => {
      window.longest = Math.max(window.longest, performance.now() - last);
      last = performance.now();
    }, 10);
  });
  await open('big.txt', Array.from({ length: 400_000 }, (_, i) => 'row ' + (i * 7919 % 400_000)).join('\r\n') + '\r\n');
  await page.waitForFunction(() => document.querySelector('#result-size').textContent.startsWith('400,000 lines'));
  await add('Sort');
  const [, sorted] = await save();
  assert.equal(sorted.length, 400_000 * 6 + 2_288_890);
  assert.ok(sorted.startsWith('row 0\r\nrow 1\r\nrow 2\r\n') && sorted.endsWith('\r\nrow 399999\r\n'));
  const longest = await page.evaluate(() => (clearInterval(window.watching), window.longest));
  assert.ok(longest < 1000, 'The page stopped for ' + longest + ' ms');
  assert.ok(await result.locator('.cm-line').count() < 200);

  // A list goes to another tool and back.
  await source.fill('b 1\na 2');
  await page.locator('.open-in > button').click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const [regex] = await Promise.all([page.waitForEvent('popup'), page.locator('.open-in span button', { hasText: 'Regex' }).click()]);
  regex.setDefaultTimeout(10000);
  await regex.getByText('Received from Text.').waitFor();
  assert.deepEqual(await regex.locator('#text .cm-line').allTextContents(), ['a 2', 'b 1']);
  await regex.locator('#pattern .cm-content').fill('\\w (\\d)');
  await regex.waitForSelector('#download:enabled');
  await regex.locator('.open-in > button').click();
  const [back] = await Promise.all([regex.waitForEvent('popup'), regex.locator('.open-in span button', { hasText: 'Sort, clean' }).click()]);
  back.setDefaultTimeout(10000);
  await back.getByText('Received from Regex.').waitFor();
  await back.waitForFunction(() => document.querySelector('#source-size').textContent.startsWith('3 lines'));
  await back.close();
  await regex.close();
  await page.click('#clear');
  await shows('The result appears here.');
}
