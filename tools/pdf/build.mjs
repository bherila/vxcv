import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';

// Fonts, character maps and image decoders that some PDFs need. PDF.js would
// fetch them one by one while showing a document. One file, loaded up front,
// keeps the page silent once a document is open.
const id = 'virtual:pdf-data';
const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const folders = [['standard_fonts', /\.(pfb|ttf)$/], ['cmaps', /\.bcmap$/], ['wasm', /^(jbig2|openjpeg|qcms_bg)\.wasm$/]];

export function pdfData() {
  return {
    name: 'pdf-data',
    resolveId: source => source === id ? '\0' + id : undefined,
    load(source) {
      if (source !== '\0' + id) return;
      const index = {};
      const parts = [];
      const licenses = [readFileSync(join(root, 'LICENSE'), 'utf8')];
      let at = 0;
      for (const [folder, wanted] of folders) {
        for (const file of readdirSync(join(root, folder)).sort()) {
          const data = readFileSync(join(root, folder, file));
          if (file.startsWith('LICENSE')) licenses.push(folder + '/' + file + '\n\n' + data);
          if (!wanted.test(file)) continue;
          index[file] = [at, data.length];
          parts.push(data);
          at += data.length;
        }
      }
      const header = Buffer.from(JSON.stringify(index));
      const length = Buffer.alloc(4);
      length.writeUInt32LE(header.length);
      const asset = this.emitFile({ type: 'asset', name: 'pdf-data.bin', source: gzipSync(Buffer.concat([length, header, ...parts]), { level: 9 }) });
      this.emitFile({ type: 'asset', fileName: 'assets/pdf-licenses.txt', source: licenses.join('\n\n' + '-'.repeat(72) + '\n\n') });
      return `export default import.meta.ROLLUP_FILE_URL_${asset};`;
    },
  };
}
