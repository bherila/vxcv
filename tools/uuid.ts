import { byId, copyButton, status } from './lib/ui.ts';
import { uuids } from './lib/uuids.ts';

const count = byId<HTMLInputElement>('count');
const output = byId<HTMLTextAreaElement>('result');
function generate() {
  try {
    output.value = uuids(count.valueAsNumber);
    status(count.valueAsNumber === 1 ? 'Generated one UUID.' : 'Generated ' + count.valueAsNumber + ' UUIDs.');
  } catch (error) {
    output.value = '';
    status(error instanceof Error ? error.message : 'Could not generate UUIDs.', true);
  }
}

copyButton('copy', output);
byId('generate').addEventListener('click', generate);
count.addEventListener('keydown', event => { if (event.key === 'Enter') generate(); });
generate();
