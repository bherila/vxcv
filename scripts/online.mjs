// Add the online entry points only to the cPanel deployment. The Vite HTML
// stays available for shared links, offline installation and static rollback.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { tools } from './tools.mjs';

const front = `<?php
require dirname(__DIR__).'/vxcv-site/current/public/index.php';
`;
const paths = ['index','privacy','terms',...tools.map(tool=>tool.slug)];
for (const slug of paths) {
  assert.match(slug,/^[a-z0-9-]+$/);
  writeFileSync('dist/vx-'+slug+'.php',front);
}
// Check CSP for every dynamic page against the corresponding static file.
const {headers} = await import('./headers.mjs');
for (const slug of paths) {
  assert.deepEqual(headers('vx-'+slug+'.php')['Content-Security-Policy'], headers(slug+'.html')['Content-Security-Policy'],slug);
}
