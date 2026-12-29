import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { headers } from './headers.mjs';

// Use the exact allowlist built by publish(), including optional chunks.
const worker = readFileSync('dist/sw.js', 'utf8');
export const { pages, assets } = JSON.parse(worker.match(/^const settings = (.+);$/m)[1]);
export const fileFor = route => route === '/' ? '/index.html' : pages.includes(route) ? route + '.html' : route.split('?')[0];

const types = {
  '.woff2': 'font/woff2', '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.bin': 'application/octet-stream',
  '.gz': 'application/gzip',
  '.wasm': 'application/wasm',
};

export function staticServer(pause) {
  const held = assets.find(path => path.startsWith('/assets/') && path.endsWith('.js'));
  const allowed = new Set([...pages, ...assets, '/sw.js']);
  return createServer(async (req, res) => {
    if (!allowed.has(req.url)) return res.writeHead(404).end();
    if (pause && req.url === held) await pause;
    const file = fileFor(req.url);
    const data = readFileSync('dist' + file);
    res.writeHead(200, {'Content-Type': types[extname(file)], ...headers(file)});
    res.end(data);
  });
}
