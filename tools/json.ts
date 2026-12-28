import { byId, converter } from './lib/ui.ts';
import { formatJson } from './lib/json-format.ts';

converter({
  format: text => formatJson(text, byId<HTMLSelectElement>('indent').value === '4' ? '    ' : '  '),
  minify: text => formatJson(text, ''),
  validate: text => {
    JSON.parse(text);
    return text;
  },
}, ['toon', 'csv', 'diff', 'tokens', 'mask']);
