import { byId, converter } from './lib/ui.ts';
import { csvToJson, jsonToCsv } from './lib/csv-convert.ts';

const choice = byId<HTMLSelectElement>('delimiter');
const delimiter = () => choice.value === 'tab' ? '\t' : choice.value;
converter({
  toJson: text => csvToJson(text, delimiter()),
  toCsv: text => jsonToCsv(text, delimiter()),
}, ['json', 'toon', 'diff', 'tokens', 'text', 'mask', 'spreadsheet']);
