import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { render } from './render.mjs';
import { tools } from './tools.mjs';

// Both CI and deploy run this pass. Only deploy has the public app settings.
export function publish(list, switcher, site = 'vxcv.com') {
  writeFileSync('dist/index.html', render(list, switcher, site));
  writeFileSync('dist/tool-slugs.json', JSON.stringify(tools.map(tool => tool.slug)));
  const pages = { '/': 'index.html' };
  for (const {slug} of [...tools, {slug: 'privacy'}, {slug: 'terms'}]) {
    const path = 'dist/' + slug + '.html';
    writeFileSync(path, render(list, switcher, site, readFileSync(path, 'utf8')));
    pages['/' + slug] = slug + '.html';
  }

  // Only known static resources are eligible for offline storage. A changed
  // directory, shell, bundle or worker must get a fresh cache.
  const assets = ['/app.js?v=8', '/styles.css?v=8', '/theme.js', '/favicon.svg',
    '/manifest.webmanifest', '/icon-192.png', '/icon-512.png',
    ...readdirSync('dist/assets').filter(name => name === 'eng.traineddata.gz' || /\.(js|css|woff2|bin|wasm)$/.test(name)).sort().map(name => '/assets/' + name)];
  const worker = readFileSync('scripts/offline.js', 'utf8');
  const version = createHash('sha256').update(worker);
  for (const [route, file] of Object.entries(pages)) version.update(route).update(readFileSync('dist/' + file));
  for (const asset of assets) version.update(asset).update(readFileSync('dist' + asset.split('?')[0]));
  const settings = {cache: 'vxcv-static-' + version.digest('hex').slice(0, 20), pages: Object.keys(pages), assets};
  writeFileSync('dist/sw.js', 'const settings = ' + JSON.stringify(settings) + ';\n' + worker);
}

if (import.meta.main) publish(process.env.PUBLIC_APPS_JSON, process.env.APP_SWITCHER_URL);
