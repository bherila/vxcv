import { readFileSync } from 'node:fs';

// Pin one portable LSTM core instead of shipping a different core for each
// instruction set. The engine expects the model at a fixed relative path.
const id = 'virtual:ocr-assets';
export function ocrAssets() {
  return {
    name: 'ocr-assets',
    resolveId: source => source === id ? '\0' + id : undefined,
    load(source) {
      if (source !== '\0' + id) return;
      this.emitFile({
        type: 'asset', fileName: 'assets/eng.traineddata.gz',
        source: readFileSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),
      });
      const paths = {
        workerPath: ['ocr-worker.js', 'tesseract.js/dist/worker.min.js'],
        corePath: ['ocr-core.js', 'tesseract.js-core/tesseract-core-lstm.wasm.js'],
      };
      return Object.entries(paths).map(([key, [name, path]]) => {
        const ref = this.emitFile({ type: 'asset', name, source: readFileSync('node_modules/' + path) });
        return 'export const ' + key + ' = import.meta.ROLLUP_FILE_URL_' + ref + ';';
      }).join('\n');
    },
  };
}
