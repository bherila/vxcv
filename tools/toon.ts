import { toonToJson, jsonToToon } from './lib/toon.ts';
import { byId, copyButton, status } from './lib/ui.ts';
import { sharing } from './share.ts';

const toon = byId<HTMLTextAreaElement>('toon');
const json = byId<HTMLTextAreaElement>('json');
let valid = false;

function convert(input: HTMLTextAreaElement) {
  const output = input === toon ? json : toon;
  valid = false;
  output.value = '';
  status();
  if (!input.value.trim()) return;
  try {
    output.value = input === toon ? toonToJson(input.value) : jsonToToon(input.value);
    valid = true;
  } catch (error) {
    status(error instanceof Error ? error.message : 'Invalid input.', true);
  }
}
for (const input of [toon, json]) {
  input.oninput = () => convert(input);
  copyButton('copy-' + input.id, input);
}
sharing('toon', () => valid ? toon.value : '', text => {
  toon.value = text;
  convert(toon);
});
