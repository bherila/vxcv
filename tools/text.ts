import './text.css';
import { EditorState, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { editor } from './lib/editor.ts';
import { append, decode, lineBreak, toDoc } from './lib/text-chunks.ts';
import { textClient } from './lib/text-client.ts';
import type { Counts, Step } from './lib/text-steps.ts';
import { openIn, receive } from './lib/transfer.ts';
import { byId, status } from './lib/ui.ts';

const maxBytes = 100 * 1024 * 1024;

// ---- Steps ----

type Field = { key: string; label: string; type?: 'check' | 'number' } |
  { key: string; label: string; choices: [value: string, name: string][] };
const separators: [string, string][] = [[',', 'Comma'], [', ', 'Comma and space'], [';', 'Semicolon'], ['\t', 'Tab'], [' ', 'Space'], ['|', 'Bar']];
const separator: Field = { key: 'separator', label: 'Separator', choices: separators };

const kinds: { name: string; step: Step; fields?: Field[] }[] = [
  { name: 'Trim spaces', step: { kind: 'trim' } },
  { name: 'Collapse repeated spaces', step: { kind: 'collapse' } },
  { name: 'Remove empty lines', step: { kind: 'empty' } },
  { name: 'Remove duplicate lines', step: { kind: 'unique', ignoreCase: false }, fields: [{ key: 'ignoreCase', label: 'Ignore case', type: 'check' }] },
  { name: 'Sort', step: { kind: 'sort', order: 'up' }, fields: [{ key: 'order', label: 'Order', choices: [['up', 'A to Z'], ['down', 'Z to A']] }] },
  { name: 'Reverse order', step: { kind: 'reverse' } },
  { name: 'Upper case', step: { kind: 'upper' } },
  { name: 'Lower case', step: { kind: 'lower' } },
  { name: 'Capitalize words', step: { kind: 'capitalize' } },
  { name: 'Find and replace', step: { kind: 'replace', find: '', replacement: '', matchCase: true, regex: false }, fields: [
    { key: 'find', label: 'Find' },
    { key: 'replacement', label: 'Replace with' },
    { key: 'matchCase', label: 'Match case', type: 'check' },
    { key: 'regex', label: 'Regular expression', type: 'check' },
  ] },
  { name: 'Keep one column', step: { kind: 'column', separator: ',', column: '1' }, fields: [
    separator, { key: 'column', label: 'Column', type: 'number' },
  ] },
  { name: 'Add before or after', step: { kind: 'affix', before: '', after: '' }, fields: [
    { key: 'before', label: 'Before' }, { key: 'after', label: 'After' },
  ] },
  { name: 'Number lines', step: { kind: 'number', after: '. ' }, fields: [{ key: 'after', label: 'After the number' }] },
  { name: 'Join lines', step: { kind: 'join', separator: ', ' }, fields: [separator] },
  { name: 'Split lines', step: { kind: 'split', separator: ',' }, fields: [separator] },
];

type Item = { step: Step; name: string; row: HTMLLIElement; title: HTMLElement; note: HTMLElement; up: HTMLButtonElement; down: HTMLButtonElement; drop: HTMLButtonElement };
const items: Item[] = [];

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function button(text: string, action: () => void) {
  const node = element('button', text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function control(field: Field, values: Record<string, string | boolean>) {
  const label = element('label');
  const set = (value: string | boolean) => {
    values[field.key] = value;
    change();
  };
  if (!('choices' in field)) {
    const input = element('input');
    input.type = field.type === 'check' ? 'checkbox' : field.type ?? 'text';
    if (field.type === 'check') {
      input.checked = Boolean(values[field.key]);
      input.addEventListener('change', () => set(input.checked));
      label.append(input, field.label);
      return [label];
    }
    if (field.type === 'number') input.min = '1';
    input.value = String(values[field.key]);
    input.autocomplete = 'off';
    input.autocapitalize = 'off';
    input.spellcheck = false;
    input.addEventListener('input', () => set(input.value));
    label.append(field.label, input);
    return [label];
  }
  const select = element('select');
  select.append(...field.choices.map(([value, name]) => new Option(name, value)));
  select.value = String(values[field.key]);
  label.append(field.label, select);
  if (field !== separator) {
    select.addEventListener('change', () => set(select.value));
    return [label];
  }
  const other = element('input');
  other.type = 'text';
  other.hidden = true;
  other.autocomplete = 'off';
  other.ariaLabel = 'Other separator';
  select.append(new Option('Other', 'other'));
  const update = () => {
    other.hidden = select.value !== 'other';
    set(other.hidden ? select.value : other.value);
  };
  select.addEventListener('change', () => {
    update();
    if (!other.hidden) other.focus();
  });
  other.addEventListener('input', update);
  return [label, other];
}

function add(kind: typeof kinds[number]) {
  const step = { ...kind.step };
  const row = element('li');
  const title = element('strong');
  const note = element('span', '', 'note');
  const controls = element('span', '', 'controls');
  const item: Item = {
    step, name: kind.name, row, title, note,
    up: button('↑', () => move(item, -1)),
    down: button('↓', () => move(item, 1)),
    drop: button('Remove', () => remove(item)),
  };
  controls.append(note, item.up, item.down, item.drop);
  row.append(title, ...(kind.fields ?? []).flatMap(field => control(field, step as unknown as Record<string, string | boolean>)), controls);
  items.push(item);
  byId('steps').append(row);
  number();
  return item;
}

function number() {
  items.forEach(({ title, name, up, down, drop }, index) => {
    const step = 'step ' + (index + 1) + ', ' + name;
    title.textContent = index + 1 + '. ' + name;
    up.ariaLabel = 'Move ' + step + ', up';
    down.ariaLabel = 'Move ' + step + ', down';
    drop.ariaLabel = 'Remove ' + step;
    up.disabled = index === 0;
    down.disabled = index === items.length - 1;
  });
  byId('jump-steps').textContent = 'Edit steps (' + items.length + ')';
  byId('no-steps').hidden = items.length > 0;
}

function move(item: Item, by: number) {
  const from = items.indexOf(item);
  items.splice(from, 1);
  items.splice(from + by, 0, item);
  item.row[by < 0 ? 'after' : 'before'](items[from].row);
  number();
  change();
  // The button for this direction is disabled at the end of the list.
  const [same, other] = by < 0 ? [item.up, item.down] : [item.down, item.up];
  (same.disabled ? other : same).focus();
  status(item.name + ' is now step ' + (from + by + 1) + ' of ' + items.length + '.');
}

function remove(item: Item) {
  const at = items.indexOf(item);
  items.splice(at, 1);
  item.row.remove();
  number();
  change();
  const next = items[at] ?? items[at - 1];
  (next?.drop ?? byId('add').querySelector('button')!).focus();
  status('Removed ' + item.name + '.');
}

byId('add').append(...kinds.map(kind => button(kind.name, () => {
  const { row } = add(kind);
  change();
  row.querySelector<HTMLElement>('select, input')?.focus();
  status(kind.name + ' is step ' + items.length + '.');
})));

// ---- Text ----

let ending = '\n';
let fileName = '';
let version = 0;
let timer = 0;
let slow = 0;
let working = 0;
let shown = Text.empty;
// Empty while the input or the steps are newer than the result.
let result: Blob | Error | undefined;
let waiting: ((outcome: Blob | Error) => void)[] = [];

const source = editor(byId('source'), 'Input', 'Paste text or drop a file…', [
  EditorView.domEventHandlers({
    drop(event) {
      const file = event.dataTransfer?.files[0];
      if (!file) return false;
      event.preventDefault();
      void openFile(file);
      return true;
    },
  }),
  EditorView.updateListener.of(update => {
    if (!update.docChanged) return;
    version++;
    if (!update.state.doc.length) forget();
    change();
  }),
]);
const output = editor(byId('result'), 'Result', 'The result appears here.', [
  EditorState.readOnly.of(true), EditorView.contentAttributes.of({ inputmode: 'none' }),
]);

function forget() {
  ending = '\n';
  fileName = '';
}

const plural = (value: number, unit: string) => value.toLocaleString() + ' ' + unit + (value === 1 ? '' : 's');
function size(id: string, counts?: Counts) {
  byId(id).textContent = counts ? [plural(counts.lines, 'line'), plural(counts.words, 'word'), plural(counts.characters, 'character')].join(' · ') : '';
}

const client = textClient({
  progress(step) {
    if (step === working) return;
    working = step;
    if (slow === -1) showWorking();
  },
  part(text) { shown = append(shown, text); },
  done({ before, after, effects, blob }) {
    size('source-size', before);
    size('result-size', after);
    items.forEach(({ note }, index) => {
      note.textContent = before.characters ? effects[index].note : '';
      note.classList.toggle('skipped', before.characters > 0 && Boolean(effects[index].skipped));
    });
    show(shown);
    if (slow === -1) status();
    settle(blob);
  },
  failed(message) {
    for (const { note } of items) note.textContent = '';
    size('result-size');
    show(Text.empty);
    status(message, true);
    settle(new Error(message));
  },
});

const showWorking = () => status(items.length ? 'Working on step ' + (working + 1) + '…' : 'Working…');

function show(doc: Text) {
  const { scrollTop, scrollLeft } = output.view.scrollDOM;
  output.load(doc);
  output.view.requestMeasure({ read() {}, write() { output.view.scrollDOM.scrollTo(scrollLeft, scrollTop); } });
}

function settle(outcome: Blob | Error) {
  window.clearTimeout(slow);
  slow = 0;
  result = outcome;
  for (const resolve of waiting) resolve(outcome);
  waiting = [];
}

function change() {
  result = undefined;
  client.stop();
  status();
  window.clearTimeout(slow);
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    working = 0;
    slow = window.setTimeout(() => {
      slow = -1;
      showWorking();
      size('result-size');
      for (const { note } of items) note.textContent = '';
    }, 400);
    shown = Text.empty;
    void client.run(source.view.state.doc, items.map(item => item.step), ending);
  }, source.view.state.doc.length > 5_000_000 ? 400 : 120);
}

async function load(text: string) {
  const active = ++version;
  const doc = await toDoc(text);
  if (active !== version) return false;
  forget();
  ending = lineBreak(text);
  source.load(doc);
  change();
  return true;
}

async function openFile(file: File) {
  const active = ++version;
  if (file.size > maxBytes) return status('Choose a file up to 100 MB.', true);
  status('Opening ' + file.name + '…');
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    if (active === version) status('Could not read this file.', true);
    return;
  }
  if (active !== version) return;
  let text;
  try {
    text = decode(bytes);
  } catch {
    return status('This file is not UTF-8 text. Save it as UTF-8 and open it again.', true);
  }
  if (await load(text)) fileName = file.name;
}

// ---- Result ----

class Problem extends Error {}

// The result for the input and steps as they are now, once it is ready.
async function current() {
  const blob = result ?? await new Promise<Blob | Error>(resolve => waiting.push(resolve));
  if (blob instanceof Error) throw new Problem(blob.message);
  if (!blob.size) throw new Problem('The result is empty. Add text or change a step.');
  return blob;
}

const skipped = () => {
  const count = document.querySelectorAll('#steps .skipped').length;
  return count ? ' ' + plural(count, 'step') + (count === 1 ? ' was' : ' were') + ' skipped.' : '';
};

byId('copy').addEventListener('click', async () => {
  const blob = current();
  const problem = blob.then(() => null, (error: Error) => error.message);
  if (!result) status('Copying…');
  try {
    // Safari needs the clipboard call to start during the click.
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
    status('Copied.' + skipped());
  } catch {
    status(await problem ?? 'Could not copy the result. Use Download.', true);
  }
});

byId('download').addEventListener('click', async () => {
  try {
    const link = element('a');
    link.href = URL.createObjectURL(await current());
    link.download = fileName ? fileName.replace(/(\.[^.]*)?$/, '-result$1') : 'result.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    status('Saved ' + link.download + '.' + skipped());
  } catch (error) {
    status(error instanceof Problem ? error.message : 'Could not save this file.', true);
  }
});

openIn(byId('download'), ['csv', 'spreadsheet', 'mask', 'diff', 'tokens', 'regex'], () =>
  result instanceof Blob && !result.size ? {} : current().then(async blob => ({ text: await blob.text() })));

// ---- Controls ----

byId('jump-steps').addEventListener('click', () => {
  const heading = byId('steps-label');
  heading.focus();
  heading.scrollIntoView({ block: 'start' });
});
byId('jump-result').addEventListener('click', () => {
  output.view.focus();
  byId('result').scrollIntoView({ block: 'center' });
});

const file = byId<HTMLInputElement>('file');
byId('open').addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  if (file.files?.[0]) void openFile(file.files[0]);
  file.value = '';
});
byId('clear').addEventListener('click', () => {
  client.clear();
  show(Text.empty);
  void load('');
  source.view.focus();
});
byId('source-label').addEventListener('click', () => source.view.focus());
byId('result-label').addEventListener('click', () => output.view.focus());

for (const name of ['Trim spaces', 'Remove empty lines']) add(kinds.find(kind => kind.name === name)!);
change();
receive(({ text = '' }) => void load(text));
