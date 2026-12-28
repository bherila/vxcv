import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export async function checkRegex(page) {
  const pattern = page.locator('#pattern .cm-content');
  const text = page.locator('#text .cm-content');
  const summary = value => page.waitForFunction(value => document.querySelector('#summary').textContent === value, value);
  const save = async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
    return [download.suggestedFilename(), readFileSync(await download.path(), 'utf8')];
  };
  const paste = (locator, value) => locator.evaluate((node, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, value);

  // The site's policy must not block the editor's styles.
  assert.equal(await page.locator('#text .cm-editor').evaluate(node => getComputedStyle(node).display), 'flex');
  await pattern.focus();
  await paste(pattern, '/(?<key>\\w+)=(?<value>\\d+)( !)?/gi');
  assert.equal(await page.innerText('#flags'), 'gi');
  await text.fill('a=1 b=22 !\nskip\nC=3');
  await summary('3 matches');
  await page.waitForFunction(() => document.querySelectorAll('#results tbody tr').length === 3 &&
    !document.querySelector('#results tbody').textContent.includes('…'));
  assert.deepEqual(await page.locator('#results tbody tr').allInnerTexts(), ['1\ta\t1\t', '1\tb\t22\t !', '3\tC\t3\t']);
  await page.locator('#text .match.g2').nth(2).waitFor();
  assert.deepEqual(await page.locator('#text .match.g2').allInnerTexts(), ['1', '22', '3']);
  const colors = await page.evaluate(() => {
    const style = (root, selector) => getComputedStyle(root.querySelector(selector));
    return [style(document.querySelector('#pattern').shadowRoot, '.special.g2').color,
      style(document, '#results th b.g2').backgroundColor];
  });
  assert.deepEqual(colors, ['rgb(168, 82, 0)', 'rgb(168, 82, 0)']);
  assert.deepEqual(await save(), ['matches.csv', 'key,value,group_3\na,1,\nb,22," !"\nC,3,\n']);

  await page.click('#next');
  assert.equal(await page.innerText('#position'), '2 of 3');
  await page.locator('#results tbody button').nth(2).click();
  assert.equal(await page.innerText('#position'), '3 of 3');
  assert.equal(await page.locator('#text .match.current.g1').innerText(), 'C');

  await page.click('#show-list');
  await page.selectOption('#group', { label: 'key' });
  await text.fill('a=1 b=2 a=3');
  await summary('3 matches');
  // No export of unfiltered rows while the worker is finding unique values.
  assert.ok(await page.evaluate(() => {
    document.querySelector('#unique').click();
    return document.querySelector('#download').disabled && document.querySelector('#copy').disabled;
  }));
  await page.waitForFunction(() => document.querySelector('#list-count').textContent === '2 lines');
  assert.deepEqual(await save(), ['matches.txt', 'a\nb\n']);

  // Changing the selected group must invalidate the previous unique rows.
  assert.ok(await page.evaluate(() => {
    const group = document.querySelector('#group');
    group.value = '2';
    group.dispatchEvent(new Event('change'));
    return document.querySelector('#download').disabled;
  }));
  assert.equal((await save())[1], '1\n2\n3\n');

  // Switching views during the debounce must not re-enable stale results.
  assert.ok(await page.evaluate(() => {
    document.querySelector('[data-flag=s]').click();
    document.querySelector('#show-table').click();
    return document.querySelector('#download').disabled;
  }));
  await page.click('[data-flag=s]');
  await page.click('#show-list');

  await pattern.fill('(a');
  await summary('Check the pattern: unterminated group.');
  assert.ok(await page.isDisabled('#download'));

  // Incremental edits must leave the worker with the same text as the editor.
  await pattern.fill('[a-z]+');
  await text.fill('one two');
  await summary('2 matches');
  await text.press('End');
  await page.keyboard.type(' three');
  await summary('3 matches');
  await text.press('Home');
  await page.keyboard.type('zero ');
  await summary('4 matches');
  await page.uncheck('#unique');
  await page.selectOption('#group', '0');
  assert.equal((await save())[1], 'zero\none\ntwo\nthree\n');

  // A runaway pattern can be stopped, or replaced by editing the pattern.
  await text.fill('a'.repeat(40) + '!');
  await pattern.fill('(a+)+$');
  await summary('Searching…');
  await page.click('#stop');
  await summary('The search was stopped.');
  await pattern.fill('(a*)*$');
  await summary('Searching…');
  await pattern.fill('a+');
  await summary('1 match');

  // Clearing the editor must also discard a pending asynchronous file read.
  await page.evaluate(() => {
    const file = new File(['stale'], 'old.log');
    let complete;
    file.text = () => new Promise(resolve => { complete = resolve; });
    const files = new DataTransfer();
    files.items.add(file);
    const input = document.querySelector('#file');
    input.files = files.files;
    input.dispatchEvent(new Event('change'));
    document.querySelector('#clear').click();
    complete('stale');
  });
  await summary('0 matches');
  assert.match(await page.innerText('#size'), /^0 characters/);

  // A large file scrolls to its end with only the visible rows in the page.
  await page.click('#show-table');
  const lines = Array.from({ length: 200_000 }, (_, i) => 'row ' + i + ' ok').join('\r\n');
  await page.setInputFiles('#file', { name: 'big.log', mimeType: 'text/plain', buffer: Buffer.from(lines) });
  await pattern.fill('^row (\\d+) ok$');
  await page.click('[data-flag=i]');
  await page.click('[data-flag=m]');
  await summary((200_000).toLocaleString('en-US') + ' matches');
  await page.locator('#results').evaluate(node => { node.scrollTop = node.scrollHeight; });
  await page.getByRole('cell', { name: '199999', exact: true }).waitFor();
  assert.ok(await page.locator('#results tbody tr').count() < 60);
  assert.ok(await page.locator('#text .cm-line').count() < 200);
  await page.locator('#previous').scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => scrollY);
  await page.click('#previous');
  await page.locator('#text .match.current', { hasText: '199999' }).first().waitFor();
  assert.equal(await page.evaluate(() => scrollY), scrolled);
  const [, csv] = await save();
  assert.equal(csv.split('\n').length, 200_002);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
