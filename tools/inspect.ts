import './inspect.css';
import { tools } from '../scripts/tools.mjs';
import { compareChecksum, sums } from './lib/checksums.ts';
import type { Sum } from './lib/checksums.ts';
import type { Report, Row } from './lib/file-details.ts';
import type { Answer, Job } from './lib/inspect-worker.ts';
import { openIn, receive } from './lib/transfer.ts';
import { byId, copyButton, status } from './lib/ui.ts';

type Entry = {
  file: File;
  card: HTMLButtonElement;
  line: HTMLSpanElement;
  report?: Report;
  trouble?: string;
  sums: Partial<Record<Sum, string>>;
  halted?: string; // why the checksums are missing
};

const root = document.querySelector<HTMLElement>('[data-tool=inspect]')!;
const button = (id: string) => byId<HTMLButtonElement>(id);
const wanted = byId<HTMLTextAreaElement>('wanted');
const picker = byId<HTMLInputElement>('files');
const patience = 60_000;

let entries: Entry[] = [];
let selected: Entry | undefined;
let drawn: Report | undefined;
let checker: { stop(): void } | undefined;
let hashing: { entry: Entry; stop(): void } | undefined;

const count = (n: number, word: string) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');
const size = (n: number) => n < 1000 ? count(n, 'byte') : n < 999_500 ? Math.round(n / 1000) + ' KB' : n < 999_500_000 ? (n / 1e6).toFixed(1) + ' MB' : (n / 1e9).toFixed(1) + ' GB';
// Characters that reorder text would make a disguised name look right.
const shown = (name: string) => name.replace(/[\0-\x1f\u202a-\u202e\u2066-\u2069]/g, '\ufffd');
const done = (entry: Entry) => sums.every(sum => entry.sums[sum]);

function run(job: Job, listen: (answer: Answer) => void) {
  const worker = new Worker(new URL('./lib/inspect-worker.ts', import.meta.url), { type: 'module' });
  let live = true;
  const stop = () => {
    live = false;
    worker.terminate();
  };
  const hear = (answer: Answer) => {
    if (!live) return;
    if (!('progress' in answer)) stop();
    listen(answer);
  };
  worker.addEventListener('message', ({ data }: MessageEvent<Answer>) => hear(data));
  worker.addEventListener('error', () => hear({ error: true }));
  worker.postMessage(job);
  return stop;
}

// ---- What each file is, one at a time ----

function check() {
  if (checker) return;
  const entry = selected && !selected.report && !selected.trouble ? selected : entries.find(({ report, trouble }) => !report && !trouble);
  if (!entry) return;
  const finish = (trouble?: string) => {
    window.clearTimeout(timer);
    checker = undefined;
    entry.trouble = trouble;
    show(entry);
    check();
  };
  const stop = run({ file: entry.file }, answer => {
    if ('report' in answer) entry.report = answer.report;
    finish('report' in answer ? undefined : 'This file could not be read. It may have moved or changed, or it may be a folder. Add it again to retry.');
  });
  const timer = window.setTimeout(() => {
    stop();
    finish('Checking this file took too long, so it was stopped.');
  }, patience);
  checker = { stop() { window.clearTimeout(timer); stop(); } };
}

// ---- Checksums ----

// Only the selected file, and files of equal size that could be copies, are read in full.
function hash() {
  const wants = (entry: Entry) => !done(entry) && !entry.halted;
  const next = selected && wants(selected) ? selected :
    entries.find(entry => wants(entry) && entries.some(other => other !== entry && other.file.size === entry.file.size));
  if (!next || hashing?.entry === next) return;
  if (hashing && hashing.entry !== selected && next !== selected) return;
  hashing?.stop();
  const shares = sums.map(() => 0);
  const stops = sums.map((sum, i) => next.sums[sum] ? () => {} : run({ file: next.file, sum }, answer => {
    if ('progress' in answer) {
      shares[i] = answer.progress;
      if (next === selected) showProgress(Math.min(...shares.filter((_, i) => !next.sums[sums[i]])));
      return;
    }
    if ('sum' in answer) next.sums[sum] = answer.sum;
    else halt('This file could not be read, so there are no checksums.');
    if (done(next)) hashing = undefined;
    show(next);
    if (selected && selected !== next) show(selected);
    hash();
  }));
  hashing = { entry: next, stop: () => stops.forEach(stop => stop()) };
  showProgress(0);
}

function halt(reason: string) {
  if (!hashing) return;
  hashing.stop();
  hashing.entry.halted = reason;
  hashing = undefined;
}

function showProgress(share: number) {
  byId<HTMLProgressElement>('progress').value = share;
  byId('percent').textContent = Math.floor(share * 100) + '%';
}

// ---- Page ----

function list(id: string, rows: Row[]) {
  byId(id).replaceChildren(...rows.map(([name, value]) => {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = name;
    detail.textContent = value;
    row.append(term, detail);
    return row;
  }));
}

function tone(id: string, text: string, kind = '') {
  // Unchanged text is left alone so screen readers do not repeat it.
  if (byId(id).textContent !== text) byId(id).textContent = text;
  byId(id).className = kind;
}

const removers: Record<string, string> = {
  docx: 'In Word on a computer, Inspect Document can.',
  xlsx: 'In Excel on a computer, Inspect Document can.',
  pptx: 'In PowerPoint on a computer, Inspect Document can.',
};

function show(entry: Entry) {
  const { file, report, trouble } = entry;
  const bad = report?.tone === 'bad';
  entry.card.ariaPressed = String(entry === selected);
  entry.line.className = bad ? 'bad' : '';
  entry.line.textContent = size(file.size) + ' · ' + (trouble ? 'Not checked' : !report ? 'Checking…' : bad ? 'Not what it says' :
    report.found.length ? count(report.found.length, 'private detail') : report.type);
  if (entry !== selected) return;

  tone('type', report?.type ?? (trouble ? 'Not checked' : 'Checking…'));
  tone('note', report?.note ?? trouble ?? '', trouble ? 'bad' : report?.tone);
  const copies = entries.filter(other => other !== entry && entry.sums['SHA-256'] && other.sums['SHA-256'] === entry.sums['SHA-256']);
  tone('same', copies.length ? 'Identical to ' + copies.map(copy => shown(copy.file.name)).join(', ') + ', byte for byte.' : '');

  const found = report?.found ?? [];
  if (report !== drawn) {
    list('found', found);
    list('more', report?.more ?? []);
    drawn = report;
  }
  byId('found').hidden = !found.length;
  tone('checked', report?.checked ?? '', 'notice');
  const offered = (slug: string) => tools.some(tool => tool.slug === slug && tool.takes);
  const image = ['jpeg', 'png', 'webp', 'avif', 'gif', 'heic'].includes(report?.id ?? '') && offered('images');
  const pdf = report?.id === 'pdf' && offered('pdf');
  byId('to-images').hidden = !image;
  byId('to-pdf').hidden = !pdf;
  byId('advice').textContent = !found.length ? '' : image ? 'Images can make a copy without these.' :
    ['This tool can’t remove these.', removers[report!.id]].filter(Boolean).join(' ');
  byId('next').hidden = !image && !pdf && !found.length;

  for (const sum of sums) {
    const id = sum.toLowerCase();
    byId(id).textContent = entry.sums[sum] ?? (entry.halted ? 'Not calculated' : 'Calculating…');
    button('copy-' + id).disabled = !entry.sums[sum];
  }
  byId('working').hidden = done(entry) || Boolean(entry.halted);
  button('calculate').hidden = done(entry) || !entry.halted;
  compare();
}

function compare() {
  if (!selected) return;
  const { message, tone: kind } = compareChecksum(wanted.value, selected.sums);
  const waiting = message && !kind;
  tone('match', waiting && selected.halted ? selected.halted : message, kind);
}

function pick(entry: Entry) {
  const before = selected;
  selected = entry;
  status();
  if (before) show(before);
  show(entry);
  if (hashing && hashing.entry !== entry && !done(entry)) {
    hashing.stop();
    hashing = undefined;
  }
  hash();
}

function add(files: File[]) {
  if (!files.length) return;
  const added = files.map(file => {
    const item = document.createElement('li');
    const card = document.createElement('button');
    const name = document.createElement('strong');
    const line = document.createElement('span');
    card.type = 'button';
    name.textContent = shown(file.name);
    card.append(name, line);
    item.append(card);
    byId('list').append(item);
    const entry: Entry = { file, card, line, sums: {} };
    card.addEventListener('click', () => {
      pick(entry);
      byId('type').scrollIntoView({ block: 'nearest' }); // On a phone the details sit below the list.
    });
    return entry;
  });
  entries.push(...added);
  const total = document.createElement('strong');
  total.textContent = count(entries.length, 'file');
  byId('total').replaceChildren(total, ' ' + size(entries.reduce((sum, { file }) => sum + file.size, 0)));
  byId('start').hidden = true;
  byId('bar').hidden = byId('session').hidden = false;
  added.forEach(show);
  pick(added[0]);
  check();
}

function clear() {
  checker?.stop();
  hashing?.stop();
  checker = hashing = selected = drawn = undefined;
  entries = [];
  for (const id of ['list', 'total', 'type', 'note', 'same', 'found', 'checked', 'advice', 'more', 'match', ...sums.map(sum => sum.toLowerCase())]) byId(id).replaceChildren();
  wanted.value = '';
  picker.value = '';
  document.querySelector('.arrival')?.remove();
  status();
  byId('start').hidden = false;
  byId('bar').hidden = byId('session').hidden = true;
  button('choose').focus();
}

for (const id of ['choose', 'add']) button(id).addEventListener('click', () => picker.click());
picker.addEventListener('change', () => {
  const files = [...picker.files ?? []];
  picker.value = '';
  add(files);
});
root.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  root.classList.add('dropping');
});
root.addEventListener('dragleave', event => {
  if (!root.contains(event.relatedTarget as Node | null)) root.classList.remove('dropping');
});
root.addEventListener('drop', event => {
  event.preventDefault();
  root.classList.remove('dropping');
  add([...event.dataTransfer?.files ?? []]);
});
button('clear').addEventListener('click', clear);
button('stop').addEventListener('click', () => {
  halt('The checksums were stopped.');
  if (selected) show(selected);
  button('calculate').focus();
});
button('calculate').addEventListener('click', () => {
  if (!selected) return;
  selected.halted = undefined;
  show(selected);
  hash();
  button('stop').focus();
});
wanted.addEventListener('input', compare);
for (const sum of sums) copyButton('copy-' + sum.toLowerCase(), byId(sum.toLowerCase()));

const current = () => ({ files: selected ? [selected.file] : [] });
openIn(byId('to-images').firstElementChild as HTMLElement, ['images', 'scanner', 'ocr', 'color'], current);
openIn(byId('to-pdf').firstElementChild as HTMLElement, ['pdf', 'pdfcompare'], current);
receive(({ files = [], text }) => add(text ? [...files, new File([text], 'Received text.txt')] : files));
