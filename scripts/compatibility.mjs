import assert from 'node:assert/strict';
import { firefox, webkit } from 'playwright-core';
import { pages, staticServer } from './static-site.mjs';

async function check(browser) {
  const name = browser.name();
  const server = staticServer();
  // A fresh disk-backed profile lets the engines persist a service worker.
  // On Linux ARM, headless WebKit can stop producing animation frames
  // while Playwright waits for a stable click target. CI supplies Xvfb.
  const context = await browser.launchPersistentContext('', {
    viewport: { width: 390, height: 844 },
    headless: !(name === 'webkit' && process.env.DISPLAY),
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    await context.route('https://**/*', route => route.abort());
    const errors = [];
    context.on('weberror', event => errors.push(event.error().message));
    context.setDefaultTimeout(15000);
    const page = context.pages()[0] ?? await context.newPage();
    await page.bringToFront();
    await page.goto(origin);
    console.log(name, 'installing offline copy');
    await page.click('#offline');
    await page.getByText('Tools saved offline').waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

    // Shutting down the origin tests the worker fallback even in engines
    // where Playwright cannot intercept service worker network requests.
    await new Promise(resolve => server.close(resolve));
    for (const path of pages) {
      console.log(name, 'offline mobile layout', path);
      await page.goto(origin + path);
      await page.locator('main h1').waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' overflow on ' + path);
    }
    await page.goto(origin + '/json');
    await page.click('#find-tools');
    await page.fill('#finder-search', 'CSV');
    await page.keyboard.press('Enter');
    await page.waitForURL(origin + '/csv');
    await page.fill('#source', 'name,city\nAda,Montréal');
    await page.click('#toJson');
    const result = await page.inputValue('#result');
    assert.deepEqual(JSON.parse(result), [{ name: 'Ada', city: 'Montréal' }]);
    await page.click('.open-in > button');
    const [tab] = await Promise.all([
      page.waitForEvent('popup'),
      page.locator('.open-in').getByText('Tokens', { exact: true }).click(),
    ]);
    await tab.locator('.arrival strong').waitFor();
    assert.equal(tab.url(), origin + '/tokens');
    assert.equal(await tab.inputValue('#source'), result);
    await tab.waitForFunction(() => Number(document.querySelector('#count').textContent) > 0);
    assert.deepEqual(errors, [], name);
    console.log(name, 'offline transfer passed');
  } finally {
    server.close();
    await context.close();
  }
}

const browsers = { firefox, webkit };
const selected = process.argv.slice(2);
await Promise.all((selected.length ? selected : Object.keys(browsers)).map(name => check(browsers[name])));
