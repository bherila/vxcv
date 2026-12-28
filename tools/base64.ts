import { byId, converter } from './lib/ui.ts';
import { encodeText, decodeText } from './lib/encoding.ts';

const mode = byId<HTMLSelectElement>('mode');
converter({
  encode: text => encodeText(text, mode.value),
  decode: text => decodeText(text, mode.value),
}, ['json', 'diff', 'text', 'mask']);
