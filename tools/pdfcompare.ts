import './pdfcompare.css';
import { CompareError, pdfCompare } from './pdfcompare/index.ts';
import CompareWorker from './pdfcompare/worker.ts?worker&inline';
import { closeViews, draw, needsPassword, openView, ready, type View } from './pdf/viewer.ts';
import { openIn, receive } from './lib/transfer.ts';
import { byId, copyButton, status } from './lib/ui.ts';

type Entry = { name: string; size: number; doc: View };

const maxBytes = 200_000_000;
const maxPages = 2000;
const root = document.querySelector<HTMLElement>('[data-tool=pdfcompare]')!;
const slots = [...document.querySelectorAll<HTMLElement>('.slot')];
const picker = byId<HTMLInputElement>('files');
const comparison = pdfCompare(byId('comparison'), { worker: () => new CompareWorker(), draw });

let sides: [Entry?, Entry?] = [];
let session = 0; // rises when the visitor clears, so late results are dropped
let opening = false;
let chosen: number | undefined; // the slot whose button opened the picker

class Refusal extends Error {}

// Loads the fonts and decoders now, so that opening a file needs no network.
ready().then(async () => {
  const saved = await window.caches?.match(location.pathname).catch(() => undefined);
  byId('ready').textContent = saved ? 'Ready offline.' : 'Ready. This tab now works without a connection.';
}, () => { byId('ready').textContent = 'Could not finish loading. Check your connection, then choose a file to try again.'; });

function show() {
  const open = sides.filter(Boolean).length;
  root.classList.toggle('comparing', open === 2);
  byId('sides').hidden = byId('hint').hidden = byId('ready').hidden = open === 2;
  byId('bar').hidden = !open;
  byId('swap').hidden = open < 2;
  byId('copy').hidden = true;
  menu.hidden = true;
  for (const [i, slot] of slots.entries()) {
    const entry = sides[i];
    slot.classList.toggle('filled', !!entry);
    slot.querySelector('.file')!.textContent = entry?.name ?? `Drop the ${i ? 'newer' : 'older'} version here`;
    slot.querySelector('button')!.textContent = entry ? 'Choose another…' : 'Choose a PDF…';
  }
}

async function compare() {
  show();
  const [original, revised] = sides;
  if (!original || !revised) return;
  const turn = session;
  try {
    const changes = await comparison.compare(original, revised);
    if (changes) byId('copy').hidden = menu.hidden = !changes.length;
  } catch (error) {
    if (turn !== session) return;
    status(error instanceof CompareError ? error.message : 'Could not compare these files. Try again, or use shorter ones.', true);
    // Back to the two slots, so that either file can be replaced.
    root.classList.remove('comparing');
    byId('sides').hidden = false;
  }
}

function ask(name: string, again: boolean) {
  byId('question-title').textContent = name + ' needs a password';
  byId('question-error').textContent = again ? 'That password didn’t work. Try again.' : '';
  const field = byId<HTMLInputElement>('password');
  field.value = '';
  status();
  byId('question').hidden = false;
  byId('sides').hidden = byId('hint').hidden = byId('ready').hidden = true;
  field.focus();
  return new Promise<string | null>(resolve => {
    answer = value => {
      answer = undefined;
      field.value = '';
      byId('question').hidden = true;
      byId('question-title').textContent = '';
      resolve(value);
    };
  });
}
let answer: ((value: string | null) => void) | undefined;
byId('question').addEventListener('submit', event => {
  event.preventDefault();
  answer?.(byId<HTMLInputElement>('password').value);
});
byId('skip').addEventListener('click', () => answer?.(null));

async function open(file: File, other: Entry | undefined, turn: number): Promise<Entry | null> {
  if (file.size + (other?.size ?? 0) > maxBytes) throw new Refusal(`${file.name} is too large. The two files can total 200 MB.`);
  const data = new Uint8Array(await file.arrayBuffer());
  if (!new TextDecoder('latin1').decode(data.subarray(0, 1024)).includes('%PDF-')) throw new Refusal(`${file.name} is not a PDF.`);
  try {
    await ready();
  } catch {
    throw new Refusal('Could not finish loading this tool. Check your connection and try again.');
  }
  let doc: View | undefined;
  for (let password: string | undefined; !doc;) {
    if (turn !== session) return null;
    try {
      doc = await openView(data.slice(), password);
    } catch (error) {
      if (!needsPassword(error) || turn !== session) throw error;
      const reply = await ask(file.name, password !== undefined);
      if (reply === null) return null;
      password = reply;
    }
  }
  const problem = doc.isPureXfa ? `${file.name} is an interactive XFA form, which can’t be compared.`
    : doc.numPages + (other?.doc.numPages ?? 0) > maxPages ? `${file.name} has too many pages. The two files can total ${maxPages.toLocaleString('en')}.` : '';
  if (problem || turn !== session) {
    void doc.loadingTask.destroy();
    if (problem) throw new Refusal(problem);
    return null;
  }
  return { name: file.name, size: file.size, doc };
}

// Fills the given side first, then whichever is still empty.
async function add(files: File[], side?: number) {
  if (!files.length) return;
  if (opening) return status('Wait for the current file to finish opening.', true);
  opening = true;
  const turn = session;
  const problems: string[] = [];
  if (files.length > 2) problems.push('Only two files can be compared, so the rest were left out.');
  let opened = false;
  for (const [i, file] of files.slice(0, 2).entries()) {
    const at = files.length > 1 ? i : side ?? (sides[0] ? 1 : 0);
    status('Opening ' + file.name + '…');
    try {
      // With two new files, neither old one counts toward the limits.
      const entry = await open(file, files.length > 1 && !i ? undefined : sides[1 - at], turn);
      if (turn !== session) return;
      if (!entry) continue;
      comparison.clear();
      void sides[at]?.doc.loadingTask.destroy();
      sides[at] = entry;
      opened = true;
    } catch (error) {
      if (turn !== session) return;
      problems.push(error instanceof Refusal ? error.message : `Could not open ${file.name}. It may be damaged or use an unsupported format.`);
    }
  }
  opening = false;
  status(problems.join(' '), problems.length > 0);
  if (opened) void compare();
  else if (!byId('question').hidden || byId('sides').hidden) show();
}

for (const [i, slot] of slots.entries()) slot.querySelector('button')!.addEventListener('click', () => {
  chosen = i;
  picker.click();
});
picker.addEventListener('change', () => {
  const files = [...picker.files ?? []];
  picker.value = '';
  void add(files, chosen);
});
const slotAt = (event: DragEvent) => slots.findIndex(slot => slot.contains(event.target as Node));
const target = (at: number) => { for (const [i, slot] of slots.entries()) slot.classList.toggle('target', i === at); };
root.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  target(slotAt(event));
});
root.addEventListener('dragleave', event => { if (!root.contains(event.relatedTarget as Node | null)) target(-1); });
root.addEventListener('drop', event => {
  event.preventDefault();
  target(-1);
  const at = slotAt(event);
  void add([...event.dataTransfer?.files ?? []], at < 0 ? undefined : at);
});

byId('swap').addEventListener('click', () => {
  if (opening) return;
  sides = [sides[1], sides[0]];
  status();
  void compare();
});
byId('clear').addEventListener('click', () => {
  session++;
  opening = false;
  answer?.(null);
  comparison.clear();
  closeViews();
  sides = [];
  status();
  show();
  slots[0]!.querySelector('button')!.focus();
});
copyButton('copy', byId('comparison'), comparison.text);
openIn(byId('copy'), ['text', 'mask', 'markdown'], () => ({ text: comparison.text() }));
const menu = byId('copy').nextElementSibling as HTMLElement;
menu.hidden = true;
receive(({ files = [] }) => void add(files));
