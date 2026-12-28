import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';
import { pdfData } from '../tools/pdf/build.mjs';
import { tools } from './tools.mjs';
import { publish } from './publish.mjs';
import { rules } from './render.mjs';

await build({
  plugins: [pdfData()],
  worker: { format: 'es' },
  build: {
    manifest: true,
    // Keep light-dark() as written. The fallback for older browsers ignores the theme in styles.css.
    cssTarget: ['chrome123', 'firefox120', 'safari17.5'],
    rolldownOptions: {
      input: Object.fromEntries(tools.map(({slug}) => [slug, resolve('tools/' + slug + '.ts')])),
    },
  },
});

const template = readFileSync('public/index.html', 'utf8');
const shell = template.slice(template.indexOf('<body>'), template.indexOf('<main'));
const entries = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'));
for (const {slug, name, description, shares} of tools) {
  const entry = entries['tools/' + slug + '.ts'];
  const content = readFileSync('tools/' + slug + '.html', 'utf8');
  const sharing = shares ? readFileSync('tools/share.html', 'utf8') : '';
  const styles = new Set();
  function collect(chunk) {
    for (const key of chunk.imports ?? []) collect(entries[key]);
    for (const file of chunk.css ?? []) styles.add(file);
  }
  collect(entry);
  const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${name} · vxcv</title>
  <meta name="description" content="${description}">
  <meta name="referrer" content="no-referrer">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="apple-touch-icon" href="/icon-192.png">
  <link rel="icon" href="/favicon.svg">
  <script src="/theme.js"></script>
  <link rel="stylesheet" href="/styles.css?v=6">
  ${[...styles].map(file => '<link rel="stylesheet" href="/' + file + '">').join('\n  ')}
  <script src="/app.js?v=6" defer></script>
  <script type="module" src="/${entry.file}"></script>
</head>
${shell}<main class="workspace stack" data-tool="${slug}">
  <header><a href="/">← vxcv / All tools</a><h1>${name}</h1><p>${description}</p></header>
  ${content}
  ${sharing || '<footer>Runs in your browser. Your input stays on this device.</footer>'}
  <noscript>Enable JavaScript to use this tool.</noscript>
</main></body></html>`;
  writeFileSync('dist/' + slug + '.html', page);
}
rmSync('dist/.vite', {recursive: true});
// Some packages ask for their terms to be passed on.
const licenses = (name, paths) => writeFileSync('dist/assets/' + name + '-licenses.txt',
  paths.map(path => readFileSync(path, 'utf8')).join('\n\n' + '-'.repeat(72) + '\n\n'));
licenses('qr', ['node_modules/qr/LICENSE-MIT', 'node_modules/jsqr/LICENSE']);
licenses('image', [
  'node_modules/@jsquash/jpeg/LICENSE', 'node_modules/@jsquash/jpeg/codec/LICENSE.codec.md', 'node_modules/@jsquash/webp/codec/LICENSE.codec.md',
  'node_modules/@jsquash/oxipng/codec/LICENSE.codec.md', 'tools/images/avif-licenses.txt',
]);
writeFileSync('dist/.htaccess', rules(readFileSync('public/.htaccess', 'utf8')));
// The deploy job replaces these fixtures with the configured public apps.
publish(JSON.stringify([{
  name: 'Sketch', description: 'Draw together', url: 'https://sketch.example.test/',
}]), 'https://login.example.test/apps', 'example.test');
