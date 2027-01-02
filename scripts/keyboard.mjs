import assert from 'node:assert/strict';
import { tools } from './tools.mjs';

export async function checkKeyboard(page, site) {
  const press = key => page.keyboard.press(key);
  const focused = async selector => {
    assert.ok(await page.locator(selector).evaluate(node => node === document.activeElement), selector);
  };
  const card = slug => focused('#tools a[href="/' + slug + '"]');
  const [first, second, third, fourth] = tools.map(({slug}) => slug);
  await page.goto(site);
  const queries = [
    ['compress pdf', 'pdf'], ['merge pdf', 'pdf'], ['resize', 'images'], ['exif', 'images'],
    ['metadata', 'inspect'], ['wifi', 'qr'], ['Wi-Fi', 'qr'], ['checksum', 'inspect'],
    ['anonymize', 'mask'], ['remove duplicates', 'text'], ['word count', 'text'], ['timestamp', 'time'],
    ['format JSON', 'json'], ['image to pdf', 'pdf'], ['redline', 'pdfcompare'], ['compare pdf', 'pdfcompare'],
  ];
  for (const [term, slug] of queries) {
    await page.fill('#filter', term);
    assert.ok(await page.isVisible('#tools a[href="/' + slug + '"]'), term);
  }
  await page.fill('#filter', '');
  await page.selectOption('#category', 'privacy');
  assert.ok(await page.isVisible('#tools a[href="/mask"]'));
  assert.ok(await page.isHidden('#tools a[href="/time"]'));
  assert.ok(await page.isHidden('#public-apps'));
  await page.fill('#filter', 'timestamp');
  assert.ok(await page.isVisible('#empty'));
  await page.click('a[href="#apps"]');
  assert.equal(await page.inputValue('#category'), '');
  await page.click('#task-toggle');
  await press('Tab');
  await focused('#tasks a:first-child');
  await press('Escape');
  await focused('#task-toggle');
  await press('Control+k');
  for (const [term, slug] of queries) {
    await page.fill('#finder-search', term);
    assert.ok(await page.isVisible('#finder a[href="/' + slug + '"]'), term);
  }
  await press('Escape');
  await press('/');
  await focused('#filter');
  await press('ArrowDown');
  await card(first);
  await press('ArrowDown');
  await card(second);
  await page.setViewportSize({width: 1024, height: 800});
  await press('ArrowDown');
  await card(fourth);
  await press('ArrowLeft');
  await card(third);
  await press('ArrowUp');
  await card(first);
  await press('ArrowRight');
  await card(second);
  await press('ArrowUp');
  await focused('#filter');
  await page.fill('#filter', 'no matches here');
  await press('ArrowDown');
  await focused('#filter');
  await page.fill('#filter', 'table diff');
  await press('ArrowDown');
  await card('table-diff');
  await press('ArrowDown');
  await focused('.switcher');
  await press('ArrowUp');
  await card('table-diff');
  await page.click('a[href="#apps"]');
  assert.equal(await page.inputValue('#filter'), '');
  assert.ok(await page.isVisible('#public-apps'));
  await page.fill('#filter', 'Sketch');
  await press('ArrowDown');
  await focused('#public-apps a');
  await press('ArrowUp');
  await focused('#filter');
  await page.fill('#filter', '');
  await page.click('[aria-label="Pin UUID"]');
  assert.equal(await page.innerText('#favorites a'), 'UUID');
  await page.reload();
  assert.equal(await page.innerText('#favorites a'), 'UUID');
  await page.click('[aria-label="Pin UUID"]');
  await page.fill('#filter', 'table diff');
  await press('ArrowDown');

  await press('Meta+k');
  await focused('#finder-search');
  await page.keyboard.type('json');
  await press('ArrowDown');
  await focused('#finder a[href="/json"]');
  await press('ArrowUp');
  await focused('#finder-search');
  await press('Escape');
  await card('table-diff');
  await press('Enter');
  await page.waitForURL(site + '/table-diff');
  await page.click('#find-tools');
  await focused('#finder-search');
  await page.fill('#finder-search', 'sketch');
  await press('ArrowDown');
  await focused('#finder a[href="https://sketch.example.test/"]');
  await page.fill('#finder-search', 'json');
  await press('Enter');
  await page.waitForURL(site + '/json');
  await page.fill('#source', 'draft');
  await press('Home');
  await press('ArrowRight');
  await press('Control+k');
  await focused('#finder-search');
  await press('Escape');
  await focused('#source');
  assert.equal(await page.locator('#source').evaluate(input => input.selectionStart), 1);
  assert.equal(await page.inputValue('#source'), 'draft');
  await press('Meta+k');
  await page.fill('#finder-search', 'uuid');
  await press('ArrowDown');
  await press('Enter');
  await page.waitForURL(site + '/uuid');
  await page.goto(site + '/#find');
  await focused('#finder-search');
  await press('Escape');
  assert.equal(await page.locator('#recent a').first().innerText(), 'UUID');
  await page.click('#clear-recent');
  await page.evaluate(() => {
    // Simulate a new-tab activation without opening an external site in CI.
    const link = document.querySelector('#public-apps a');
    window.addEventListener('click', event => event.preventDefault(), {once: true});
    link.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, ctrlKey: true}));
  });
  await page.getByRole('link', {name: 'Sketch', exact: true}).waitFor();
  await page.click('#clear-recent');
  assert.equal(await page.locator('#recent a').count(), 0);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Storage unavailable'); };
  });
  await page.click('[aria-label="Pin UUID"]');
  await press('Control+k');
  await press('ArrowDown');
  await focused('#finder a[href="/uuid"]');
  await press('Escape');
  await page.click('[aria-label="Pin UUID"]');
  assert.equal(await page.locator('#favorites a').count(), 0);
  await page.setViewportSize({width: 360, height: 780});
}
