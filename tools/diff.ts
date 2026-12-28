import { byId, copyButton, status } from './lib/ui.ts';
import { receive } from './lib/transfer.ts';
import { compareLines } from './lib/compare.ts';

const before = byId<HTMLTextAreaElement>('original');
const after = byId<HTMLTextAreaElement>('updated');
const trim = byId<HTMLInputElement>('trim');
const result = byId('result');
const copy = byId('copy');
copyButton('copy', result);

function reset() {
  result.replaceChildren();
  result.hidden = copy.hidden = true;
  status();
}

function compare() {
  reset();
  try {
    const { parts, added, removed } = compareLines(before.value, after.value, trim.checked);
    if (!added && !removed) return status('No differences.');
    const fragment = document.createDocumentFragment();
    for (const part of parts) {
      const element = document.createElement(part.tag);
      element.textContent = part.text;
      fragment.append(element);
    }
    result.append(fragment);
    result.hidden = copy.hidden = false;
    status(added + ' added · ' + removed + ' removed');
  } catch (error) {
    status(error instanceof Error ? error.message : 'Could not compare these texts.', true);
  }
}

for (const input of [before, after, trim]) input.addEventListener('input', reset);
byId('compare').addEventListener('click', compare);
byId('swap').addEventListener('click', () => {
  [before.value, after.value] = [after.value, before.value];
  compare();
});
byId('clear').addEventListener('click', () => {
  before.value = after.value = '';
  reset();
  before.focus();
});
receive(({ text = '' }) => {
  before.value = text;
  after.focus();
});
