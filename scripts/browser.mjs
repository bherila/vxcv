import { checkConsent } from './consent.mjs';
import { checkKeyboard } from './keyboard.mjs';
import { checkPdf } from './pdf.mjs';
import { checkRegex } from './regex.mjs';
import { headers } from './headers.mjs';
import { checkTransfer } from './transfer.mjs';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { tools } from './tools.mjs';

for (const {slug, shares} of tools) {
  const other = headers(slug + '.html')['Content-Security-Policy'].match(/https?:[^ ;]+/g);
  assert.deepEqual(other, shares ? ['https://bherila.net/tools/shared/'] : null, slug);
}
assert.doesNotMatch(headers('assets/worker.js')['Content-Security-Policy'], /https?:/);
// Name tools to check only those, as in `node scripts/browser.mjs json csv`.
const only = process.argv.slice(2);
const site = 'https://vxcv.com';
const store = 'https://bherila.net';
const browser = await chromium.launch();
try {
  const context = await browser.newContext({viewport: {width: 360, height: 780}});
  const errors = [];
  const reads = [];
  const requests = [];
  await context.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    requests.push(url.href);
    if (url.origin === store && url.pathname === '/tools/shared/markdown/Ab12') {
      reads.push([request.method(), request.headers().cookie, request.headers().referer]);
      return route.fulfill({headers: {'Access-Control-Allow-Origin': site}, json: {title: 'Sample', content: '# Hello'}});
    }
    if (url.origin === store && url.pathname === '/tools/publish/markdown/Ab12') {
      return route.fulfill({contentType: 'text/html', body: '<button>Review</button>'});
    }
    if (url.hostname.startsWith('fonts.')) return route.abort();
    if (url.origin !== site || request.method() !== 'GET') {
      errors.push('Unexpected request to ' + url.origin);
      return route.abort();
    }
    const path = url.pathname === '/' ? '/index.html' :
      request.isNavigationRequest() ? '/' + url.pathname.split('/')[1] + '.html' : url.pathname;
    return route.fulfill({path: 'dist' + path, headers: headers(path)});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await checkKeyboard(page, site);
  await checkConsent(page, site);
  await page.goto(site);
  await page.fill('#filter', 'table diff');
  assert.equal(await page.locator('#tools a:visible').count(), 1);
  for (const {slug} of tools) {
    if (only.length && !only.includes(slug)) continue;
    console.log('Checking ' + slug);
    await page.goto(site + '/' + slug);
    await page.keyboard.press('Meta+k');
    await page.waitForSelector('#finder-search:focus');
    await page.keyboard.press('Escape');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), slug);
    if (slug === 'markdown') {
      await page.fill('#source', ['# Title', '<img src="https://bad.invalid/x">', '', '[test](javascript:alert(1))', '',
        '```mermaid', 'graph TD', ' A-->B', '```'].join('\n'));
      await page.waitForSelector('#preview img[src^="data:image/svg+xml"]');
      assert.equal(await page.locator('#preview a[href], #preview img[src^=http]').count(), 0);
    } else if (slug === 'toon') {
      await page.fill('#json', '{"name":"Ada"}');
      assert.match(await page.inputValue('#toon'), /name: Ada/);
      await page.fill('#toon', 'x: 12');
      assert.equal(JSON.parse(await page.inputValue('#json')).x, 12);
      await page.fill('#json', '{"id":9007199254740993}');
      assert.equal(await page.inputValue('#toon'), '');
      await page.click('#save');
      assert.match(await page.innerText('#sharing'), /valid content/);
    } else if (slug === 'tokens') {
      await page.fill('#source', 'Hello');
      await page.waitForFunction(() => document.querySelector('#count').textContent === '1');
    } else if (slug === 'diff' || slug === 'table-diff') {
      await page.fill('#original', 'id\tvalue\na\t1');
      await page.fill('#updated', 'id\tvalue\na\t2');
      await page.click('button.primary');
      await page.waitForSelector(slug === 'diff' ? '#result' : '#comparison');
    } else if (slug === 'regex') {
      await checkRegex(page);
    } else if (slug === 'pdf') {
      await checkPdf(page, requests);
    } else if (slug === 'uuid') {
      await page.click('#generate');
      assert.match(await page.inputValue('#result'), /-4[0-9a-f]{3}-/);
    } else if (!['json', 'csv', 'time', 'base64'].includes(slug)) {
      await (await import('./' + slug + '.mjs')).check(page, requests);
    } else {
      await page.fill('#source', {json:'{"a":5}', csv:'name\nAda', time:'0', base64:'hi'}[slug]);
      await page.click('button.primary');
      assert.ok((await page.inputValue(slug === 'time' ? '#iso' : '#result')).length);
      if (slug === 'base64') {
        await page.fill('#source', 'YQ0KYg==');
        for (const operation of ['decode', 'reuse', 'encode']) await page.click('#' + operation);
        assert.equal(await page.inputValue('#result'), 'YQ0KYg==');
      }
    }
  }

  await checkTransfer(page, site);
  await page.evaluate(() => localStorage.removeItem('vxcv-recent'));
  await page.goto(site + '/markdown/s/Ab12');
  assert.equal(await page.evaluate(() => localStorage.getItem('vxcv-recent')), null);
  await page.waitForSelector('#preview h1');
  await page.keyboard.press('Control+k');
  await page.waitForSelector('#finder-search:focus');
  await page.keyboard.press('Escape');
  assert.deepEqual(reads, [['GET', undefined, undefined]]);
  const pop = page.waitForEvent('popup');
  await page.click('#update');
  const popup = await pop;
  await popup.waitForSelector('button');
  await popup.evaluate(() => {
    window.addEventListener('message', e => { window.draft = e.data; });
    window.opener.postMessage({type: 'vxcv-ready', kind: 'markdown', code: 'Ab12'}, 'https://vxcv.com');
  });
  await popup.waitForFunction(() => window.draft);
  assert.deepEqual(await popup.evaluate(() => window.draft),
    {type: 'vxcv-draft', kind: 'markdown', code: 'Ab12', title: 'Sample', content: '# Hello'});
  await popup.evaluate(() => window.opener.postMessage({type: 'vxcv-saved', kind: 'markdown', code: 'Ab12'}, 'https://vxcv.com'));
  await page.getByText('Saved the reviewed version.').waitFor();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
