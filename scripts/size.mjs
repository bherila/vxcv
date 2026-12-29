import { appendFileSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { assets, fileFor, pages } from './static-site.mjs';

const files = [...pages, ...assets].map(route => {
  const data = readFileSync('dist' + fileFor(route));
  return { route, bytes: data.length, gzip: gzipSync(data).length };
});
const mb = bytes => (bytes / 1e6).toFixed(3);
const total = key => mb(files.reduce((sum, file) => sum + file[key], 0));
const report = [
  '## Offline download',
  '',
  'The installer saves ' + pages.length + ' pages and ' + assets.length + ' assets. Gzip estimates exclude HTTP headers.',
  '',
  '| Largest files | Original (MB) | Gzip (MB) |',
  '| --- | ---: | ---: |',
  ...files.sort((a, b) => b.gzip - a.gzip).slice(0, 10).map(({ route, bytes, gzip }) =>
    '| `' + route + '` | ' + mb(bytes) + ' | ' + mb(gzip) + ' |'),
  '| **All files** | **' + total('bytes') + '** | **' + total('gzip') + '** |',
  '',
].join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
