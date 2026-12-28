import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import assert from 'node:assert/strict';
import { PDFDocument } from '@cantoo/pdf-lib';
import { tools } from './tools.mjs';

const types = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.bin': 'application/octet-stream',
};
const pages = new Set(tools.map(tool => '/' + tool.slug));
const [rootPolicy, , pdfPolicy] = Array.from(readFileSync('dist/.htaccess', 'utf8').matchAll(/Content-Security-Policy "([^"]+)"/g), match => match[1]);
// Hold the first bundle so a reload exercises an in-progress installation.
const pause = Promise.withResolvers();
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path.startsWith('/assets/')) await pause.promise;
  const file = path === '/' ? '/index.html' : pages.has(path) ? path + '.html' : path;
  try {
    const data = readFileSync('dist' + file);
    res.writeHead(200, {'Content-Type': types[extname(file)], 'Content-Security-Policy': path === '/pdf' ? pdfPolicy : rootPolicy});
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
const browser = await chromium.launch();
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const context = await browser.newContext();
  await context.route('https://**/*', route => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(origin);
  await page.click('#offline');
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.installing);
  await page.reload();
  await page.getByText('Saving the twelve tools on this device…').waitFor();
  pause.resolve();
  await page.getByText('Tools saved offline').waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.evaluate(async () => {
    await fetch('/markdown/s/Fixture');
    await fetch('/toon?q=draft');
    await fetch('/api/private');
  });
  const urls = await page.evaluate(async () => {
    const names = await caches.keys();
    const cache = await caches.open(names[0]);
    return (await cache.keys()).map(entry => entry.url);
  });
  for (const url of urls) {
    assert.equal(new URL(url).origin, origin);
    assert.doesNotMatch(url, /\/s\/|draft|private/);
  }
  for (const path of pages) assert.ok(urls.includes(origin + path));
  await context.setOffline(true);
  for (const path of ['/', ...pages]) {
    const response = await page.goto(origin + path);
    assert.equal(response.status(), 200);
    assert.ok(response.fromServiceWorker(), path);
    if (path === '/markdown') {
      await page.fill('#source', ['```mermaid', 'graph TD', ' A-->B', '```'].join('\n'));
      await page.waitForSelector('#preview img[src^="data:image/svg+xml"]');
    }
    if (path === '/tokens') {
      await page.fill('#source', 'Hello');
      await page.waitForFunction(() => document.querySelector('#count').textContent === '1');
    }
    if (path === '/regex') {
      await page.locator('#pattern .cm-content').fill('a+');
      await page.locator('#text .cm-content').fill('a aa');
      await page.waitForFunction(() => document.querySelector('#summary').textContent === '2 matches');
    }
    if (path === '/pdf') {
      await page.getByText('Ready offline.').waitFor();
      const doc = await PDFDocument.create();
      doc.addPage();
      await page.setInputFiles('#files', {name: 'sample.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save())});
      await page.getByText('Keep your original').waitFor();
    }
    if (path === '/json') {
      await page.fill('#source', '{ "works": true }');
      await page.click('#minify');
      assert.equal(await page.inputValue('#result'), '{"works":true}');
    }
  }
} finally {
  pause.resolve();
  await browser.close();
  server.close();
}
