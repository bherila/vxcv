// The whole tool lives in ./pdf and uses nothing else from this site.
import { add, extractedImages } from './pdf/index.ts';
import { openIn, receive } from './lib/transfer.ts';
import { byId, copyButton } from './lib/ui.ts';

const preview = byId<HTMLTextAreaElement>('extract-preview');
copyButton('copy-text', preview);
openIn(byId('save-text'), ['text', 'mask', 'regex', 'tokens'], () => ({ text: preview.value }));
openIn(byId('save-images'), ['images', 'ocr'], () => ({ files: extractedImages() }));

receive(({ files = [] }) => void add(files));
