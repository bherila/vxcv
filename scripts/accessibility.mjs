import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { pages, staticServer } from './static-site.mjs';

const server = staticServer();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage({ viewport: {width: 360, height: 800}, reducedMotion: 'reduce', bypassCSP: true });
  await page.route('https://**/*', route => route.abort());
  const issues = [];
  await page.goto(origin);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#main:focus", {timeout: 3000});
  const targets = process.argv.slice(2);
  for (const path of targets.length ? targets : pages) {
    await page.goto(origin + path);
    await page.addScriptTag({path: 'node_modules/axe-core/axe.min.js'});
    for (const mode of ['light', 'dark']) {
      await page.emulateMedia({colorScheme: mode});
      const violations = await page.evaluate(async () => {
        await document.fonts.ready;
        const result = await window.axe.run({runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa']}});
        return result.violations.map(rule => [rule.id, rule.nodes.slice(0, 4).map(node => node.target.join(' '))]);
      });
      if (violations.length) issues.push([path, mode, violations]);
    }
  }
  assert.equal(issues.length, 0, JSON.stringify(issues));
} finally {
  await browser.close();
  server.close();
}
