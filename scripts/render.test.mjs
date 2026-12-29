import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render, rules } from './render.mjs';

const app = { name: 'Sketch', description: 'Draw together', url: 'https://sketch.example.test/' };
const switcher = 'https://login.example.test/apps';
const page = (apps, url = switcher) => render(JSON.stringify(apps), url, 'example.test');

test('shows only the selected apps in order, with one switcher link', () => {
  const html = page([app, { ...app, name: 'Memo', icon: 'label', url: 'https://memo.example.test/' }]);
  assert.ok(html.indexOf('>Sketch<') < html.indexOf('>Memo<'));
  assert.equal(html.match(/<a class="(?:app|switcher)" /g).length, 3);
  assert.equal(html.match(/Sign in to switch apps/g).length, 1);
  assert.ok(html.includes(`href="${switcher}"`));
  assert.ok(html.includes('Draw together'));
  assert.ok(!html.includes('<!-- picker -->'));
});

test('configuration contributes text and HTTPS links only', () => {
  const html = page([{ ...app, name: '<img src=x>', description: '$& "A&B" <script>' }], switcher + '?a=1&b=2');
  assert.ok(html.includes('&lt;img src=x&gt;'));
  assert.ok(html.includes('$&amp; &quot;A&amp;B&quot; &lt;script&gt;'));
  assert.ok(html.includes('?a=1&amp;b=2'));
  for (const url of ['javascript:void(0)', '//example.test', 'http://example.test', 'https://user:pw@example.test', 'https://a.example.test/\n']) {
    assert.throws(() => page([{ ...app, url }]));
    assert.throws(() => page([app], url));
  }
});

test('missing or malformed settings stop publishing without printing the values', () => {
  for (const apps of [[], {}, [null], [app, app], [{ ...app, name: ' ' }], [{ ...app, icon: 'constructor' }]]) {
    assert.throws(() => page(apps));
  }
  assert.throws(() => render('invalid-input', switcher), (error) => !error.message.includes('invalid-input'));
  assert.throws(() => render());
  assert.throws(() => page([app], ''));
});

test('app links are single subdomain roots only', () => {
  for (const url of ['https://example.test/', 'https://a.example.test.evil.test/', 'https://a.example.test:8000/',
    'https://a.b.example.test/', 'https://a.example.test/admin', 'https://a.example.test/?x=1']) {
    assert.throws(() => page([{ ...app, url }]));
  }
});

import { tools } from './tools.mjs';
import { readFileSync } from 'node:fs';
test('each tool has one directory link and an extensionless route', () => {
  const html = page([app]);
  const routes = rules(readFileSync('public/.htaccess', 'utf8'));
  const slugs = tools.map(tool => tool.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.ok(routes.includes('^(' + slugs.join('|') + ')/?$'));
  assert.ok(routes.includes('^(markdown|toon)/s/'));
  assert.doesNotMatch(routes, /@\w+@/);
  const finder = html.split('</dialog>')[0];
  const directory = html.split('id="tools">')[1].split('</nav>')[0];
  for (const slug of slugs) {
    for (const section of [finder, directory]) assert.equal(section.split('href="/' + slug + '"').length, 2);
  }
});

test('production replacement removes the entire fixture app list on tool pages', () => {
  const marker = '<!-- finder-links --><!-- end-finder -->';
  const fixture = render(JSON.stringify([app]), switcher, 'example.test', marker);
  const deployed = render(JSON.stringify([{ ...app, name: 'Memo', url: 'https://memo.example.test/' }]),
    switcher, 'example.test', fixture);
  assert.equal(deployed.split('href="https://memo.example.test/"').length, 2);
  assert.ok(!deployed.includes('sketch.example.test'));
  assert.ok(!deployed.includes(switcher));
});
