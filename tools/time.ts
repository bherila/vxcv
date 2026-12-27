import { byId, copyButton, status } from './lib/ui.ts';
import { instant } from './lib/instant.ts';

const source = byId<HTMLInputElement>('source');
const unit = byId<HTMLSelectElement>('unit');
const fields = ['seconds', 'milliseconds', 'iso', 'local'].map(id => {
  const field = byId<HTMLInputElement>(id);
  copyButton('copy-' + id, field);
  return field;
});

function clear() {
  fields.forEach(field => { field.value = ''; });
  status();
}

function convert() {
  clear();
  try {
    const date = instant(source.value, unit.value);
    fields[0].value = String(date.getTime() / 1000);
    fields[1].value = String(date.getTime());
    fields[2].value = date.toISOString();
    fields[3].value = date.toLocaleString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
      second: '2-digit', fractionalSecondDigits: 3, timeZoneName: 'shortOffset',
    });
    status('Converted.');
  } catch (error) {
    status(error instanceof Error ? error.message : 'Invalid date.', true);
  }
}

function now() {
  const date = new Date();
  source.value = unit.value === 'iso' ? date.toISOString()
    : String(date.getTime() / (unit.value === 'seconds' ? 1000 : 1));
  convert();
}

byId('convert').addEventListener('click', convert);
byId('now').addEventListener('click', now);
source.addEventListener('input', clear);
source.addEventListener('keydown', event => { if (event.key === 'Enter') convert(); });
unit.addEventListener('change', clear);
now();
