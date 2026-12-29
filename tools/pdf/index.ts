import './style.css';
import { zipSync } from 'fflate';
import { cards } from './cards.ts';
import { engine } from './client.ts';
import { extract, ExtractionError, type Format } from './extract.ts';
import { comparison } from './compare.ts';
import type { Limits, Lock, Page, Source } from './engine/document.ts';
import type { Choice, Compressed, Input, Requests } from './engine/worker.ts';
import { parsePages } from './pages.ts';
import { closeViews, limits as limitsOf, needsPassword, openView, ready, type View } from './viewer.ts';

const id = <T extends HTMLElement = HTMLElement>(name: string) => document.getElementById(name) as T;
const button = (name: string) => id<HTMLButtonElement>(name);
const input = (name: string) => id<HTMLInputElement>(name);
const root = document.querySelector<HTMLElement>('[data-tool=pdf]')!;

const maxBytes = 200_000_000;
const maxPages = 2000;

type Entry = { name: string; kind: Source['kind']; file: Blob; password?: string; limits?: Limits; view?: View; image?: ImageBitmap; count: number };
type Item = Page & { id: number };
type Document = { view: View; size: number; notes: string[] };

let entries: Entry[] = [];
let items: Item[] = [];
let start: Item[] = [];
let past: Item[][] = [];
let selected = new Set<number>();
let anchor: number | undefined;
let nextId = 0;
let session = 0; // rises when the visitor clears, so late results are dropped
let opening = false;

const urls = new Set<string>();
const jobs = new Set<ReturnType<typeof engine>>();
const compressor = engine();

const count = (n: number, word: string) => n.toLocaleString('en') + ' ' + word + (n === 1 ? '' : 's');
const bytes = (n: number) => n < 999_500 ? Math.max(1, Math.round(n / 1000)) + ' KB' : (n / 1e6).toFixed(1) + ' MB';
const stem = () => entries[0].name.replace(/\.[^.]+$/, '') || 'document';
const stopped = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

function say(message = '', error = false) {
  id('feedback').textContent = message;
  id('feedback').classList.toggle('error', error);
}

// ---- Open files ----

ready().then(async () => {
  const saved = await window.caches?.match(location.pathname).catch(() => undefined);
  id('ready').textContent = saved ? 'Ready offline.' : 'Ready. This tab now works without a connection.';
}, () => { id('ready').textContent = 'Could not finish loading. Check your connection, then choose a file to try again.'; });

const picker = input('files');
for (const name of ['choose', 'add', 'another']) button(name).addEventListener('click', () => {
  if (name === 'another') clear();
  picker.click();
});
picker.addEventListener('change', () => {
  const files = [...picker.files ?? []];
  picker.value = '';
  void add(files);
});
root.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  root.classList.add('dropping');
});
root.addEventListener('dragleave', event => { if (!root.contains(event.relatedTarget as Node | null)) root.classList.remove('dropping'); });
root.addEventListener('drop', event => {
  event.preventDefault();
  root.classList.remove('dropping');
  void add([...event.dataTransfer?.files ?? []]);
});

class Refusal extends Error {}

export async function add(files: File[]) {
  if (!files.length) return;
  if (opening) return say('Wait for the current file to finish opening.', true);
  opening = true;
  const turn = session;
  const problems: string[] = [];
  const added: Entry[] = [];
  for (const file of files) {
    say('Opening ' + file.name + '…');
    try {
      const entry = await read(file, [...entries, ...added], turn);
      if (turn !== session) return;
      if (entry) added.push(entry);
    } catch (error) {
      if (turn !== session) return;
      problems.push(error instanceof Refusal ? error.message : `Could not open ${file.name}. It may be damaged or use an unsupported format.`);
    }
  }
  opening = false;
  say(problems.join(' '), problems.length > 0);
  if (!added.length) return show();
  const first = !entries.length;
  const fresh = added.flatMap((entry, i) => Array.from({ length: entry.count }, (_, index): Item => ({ source: entries.length + i, index, turn: 0, id: nextId++ })));
  if (added.some(entry => entry.password)) input('keep-password').checked = true;
  entries = [...entries, ...added];
  // Keep prior edits undoable after adding files. The new pages stay.
  past = past.map(previous => [...previous, ...fresh]);
  items = [...items, ...fresh];
  start = [...start, ...fresh];
  changed();
  tab = first && added.length === 1 && added[0].kind === 'pdf' ? 'compress' : 'pages';
  show();
  if (tab === 'compress') void compress();
}

async function read(file: File, others: Entry[], turn: number): Promise<Entry | null> {
  if (others.reduce((sum, entry) => sum + entry.file.size, file.size) > maxBytes) throw new Refusal(`${file.name} is too large. Open up to 200 MB at a time.`);
  const data = new Uint8Array(await file.arrayBuffer());
  if (turn !== session) return null;
  const head = String.fromCharCode(...data.subarray(0, 1024));
  const kind = head.includes('%PDF-') ? 'pdf' : head.startsWith('\xff\xd8\xff') ? 'jpeg' : head.startsWith('\x89PNG') ? 'png' : null;
  if (!kind) throw new Refusal(`${file.name} is not a PDF, JPEG or PNG.`);
  const room = (pages: number) => {
    if (others.reduce((sum, entry) => sum + entry.count, pages) > maxPages) throw new Refusal(`${file.name} has too many pages. Open up to ${maxPages.toLocaleString('en')} at a time.`);
  };
  if (kind !== 'pdf') {
    room(1);
    const full = await createImageBitmap(file);
    if (turn !== session) {
      full.close();
      return null;
    }
    const scale = Math.min(1, 260 / Math.max(full.width, full.height));
    const canvas = new OffscreenCanvas(Math.max(1, full.width * scale), Math.max(1, full.height * scale));
    canvas.getContext('2d')!.drawImage(full, 0, 0, canvas.width, canvas.height);
    full.close();
    checkCombining([...others, { name: file.name }]);
    return { name: file.name, kind, file, image: canvas.transferToImageBitmap(), count: 1 };
  }

  let password: string | undefined;
  let view: View | undefined;
  try {
    await ready();
  } catch {
    throw new Refusal('Could not finish loading this tool. Check your connection and try again.');
  }
  while (!view) {
    if (turn !== session) return null;
    try {
      view = await openView(data.slice(), password);
    } catch (error) {
      if (!needsPassword(error) || turn !== session) throw error;
      const answer = await ask({
        title: file.name + ' needs a password', text: 'The password stays on this device, like the file.',
        accept: 'Open', decline: 'Skip this file', password: true, error: password === undefined ? '' : 'That password didn’t work. Try again.',
      });
      if (answer === null) return null;
      password = answer;
    }
  }
  if (turn !== session) return null;
  const limits = await limitsOf(view);
  if (turn !== session) return null;
  const entry: Entry = { name: file.name, kind, file, password, limits, view, count: view.numPages };
  try {
    room(entry.count);
    checkCombining([...others, entry]);
    const { signed, dynamic } = await once('describe', { name: file.name, kind, bytes: data, password });
    if (turn !== session) return null;
    if (dynamic) throw new Refusal(`${file.name} is an interactive XFA form. Editing it here would lose the form, so it was not opened.`);
    if (signed && await ask({
      title: file.name + ' is signed', text: 'Any change breaks its digital signature. You can make an unsigned copy. Your signed original stays as it is.',
      accept: 'Make an unsigned copy', decline: 'Skip this file',
    }) === null) {
      void view.loadingTask.destroy();
      return null;
    }
  } catch (error) {
    void view.loadingTask.destroy();
    throw error;
  }
  return entry;
}

const fixed = (entry: Pick<Entry, 'limits'>) => entry.limits && !entry.limits.modifying && !entry.limits.documentAssembly;
function checkCombining(all: Pick<Entry, 'name' | 'limits' | 'password'>[]) {
  if (new Set(all.map(entry => entry.password).filter(Boolean)).size > 1) {
    throw new Refusal('These files use different passwords. Open them separately to keep each password.');
  }
  const blocked = all.length > 1 && all.find(fixed);
  if (blocked) throw new Refusal(`The author of ${blocked.name} doesn’t allow changes to its pages, so it can’t be combined.`);
}

type Question = { title: string; text: string; accept: string; decline: string; password?: boolean; error?: string };
let answer: ((value: string | null) => void) | undefined;

function ask(question: Question) {
  id('question-title').textContent = question.title;
  id('question-text').textContent = question.text;
  id('question-error').textContent = question.error ?? '';
  button('accept').textContent = question.accept;
  button('decline').textContent = question.decline;
  id('password-field').hidden = !question.password;
  input('password').value = '';
  say();
  id('question').hidden = false;
  id('start').hidden = true;
  (question.password ? input('password') : button('accept')).focus();
  return new Promise<string | null>(resolve => {
    answer = value => {
      answer = undefined;
      input('password').value = '';
      id('question').hidden = true;
      id('question-title').textContent = '';
      id('question-error').textContent = '';
      resolve(value);
    };
  });
}
id('question').addEventListener('submit', event => {
  event.preventDefault();
  answer?.(input('password').value);
});
button('decline').addEventListener('click', () => answer?.(null));

// ---- Shared state ----

let tab: 'compress' | 'pages' = 'compress';
const untouched = () => entries.length === 1 && entries[0].kind === 'pdf' && items.length === start.length &&
  items.every((item, i) => item === start[i]);

function show() {
  const open = entries.length > 0;
  id('start').hidden = open;
  id('bar').hidden = !open;
  id('compress').hidden = !open || tab !== 'compress';
  id('pages').hidden = !open || tab !== 'pages';
  button('show-compress').setAttribute('aria-pressed', String(tab === 'compress'));
  button('show-pages').setAttribute('aria-pressed', String(tab === 'pages'));
  if (!open) return;
  const size = entries.reduce((sum, entry) => sum + entry.file.size, 0);
  const label = document.createElement('small');
  label.textContent = ` ${count(items.length, 'page')} · ${bytes(size)}`;
  const strong = document.createElement('strong');
  strong.textContent = entries.length > 1 ? count(entries.length, 'file') : entries[0].name;
  id('name').replaceChildren(strong, label);
  id('keep-lock').hidden = !entries.some(entry => entry.password);
  if (tab === 'pages') showPages();
}

button('show-compress').addEventListener('click', () => {
  if (!items.length) return say('Add or restore a page first.', true);
  clearExtraction();
  tab = 'compress';
  say();
  show();
  if (!result && !running) void compress();
});
button('show-pages').addEventListener('click', () => openPages());
button('to-split').addEventListener('click', () => {
  openPages();
  input('every').focus();
});
function openPages() {
  tab = 'pages';
  say();
  show();
}

function clear() {
  clearExtraction();
  format.value = 'text';
  session++;
  runs++;
  opening = running = exporting = false;
  answer?.(null);
  compressor.stop();
  for (const job of jobs) job.stop();
  for (const entry of entries) entry.image?.close();
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
  entries = [];
  items = start = [];
  past = [];
  selected.clear();
  anchor = undefined;
  result = merged = undefined;
  output = undefined;
  loaded = false;
  compare.show();
  grid.show([], selected);
  closeViews();
  say();
  show();
  for (const name of ['name', 'options', 'selection', 'progress-text', 'position', 'after-label']) id(name).replaceChildren();
  outcome();
  id('quality').hidden = id('working').hidden = true;
  for (const name of ['download', 'retry', 'to-split', 'another']) id(name).hidden = true;
  input('range').value = '';
  input('keep-password').checked = true;
}
button('clear').addEventListener('click', () => {
  clear();
  button('choose').focus();
});
input('keep-password').addEventListener('change', () => {
  changed();
  if (tab === 'compress') again();
  else updateExtraction();
});

// Any edit makes the assembled document and its compressed copy out of date.
function changed() {
  runs++;
  compressor.stop();
  loaded = running = false;
  for (const view of [merged?.view, output]) void view?.loadingTask.destroy();
  merged = result = output = undefined;
}

// Keep every restriction from every source used in this particular output.
function lock(pages: Page[] | null): Lock | null {
  const used = new Set(pages?.map(page => page.source) ?? [0]);
  let password = '';
  let limits: Limits | undefined;
  for (const i of used) {
    const entry = entries[i];
    if (entry.password && input('keep-password').checked) password = entry.password;
    if (!entry.limits) continue;
    limits ??= {};
    for (const key of Object.keys(entry.limits) as (keyof Limits)[]) {
      if (entry.limits[key] === false) limits[key] = false;
    }
  }
  return password || limits ? { password, limits } : null;
}

async function request(pages: Page[] | null): Promise<Input> {
  const turn = session;
  const key = lock(pages);
  const used = new Set(pages?.map(page => page.source) ?? [0]);
  const sources = await Promise.all(entries.map(async ({ name, kind, file, password }, i): Promise<Source> =>
    ({ name, kind, password, bytes: used.has(i) ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array() })));
  if (turn !== session) throw new DOMException('Cleared', 'AbortError');
  return { sources, pages: pages?.map(({ source, index, turn }) => ({ source, index, turn })) ?? null, lock: key };
}

async function once<K extends keyof Requests>(type: K, value: Requests[K]['input']) {
  const job = engine();
  jobs.add(job);
  try {
    return await job.ask(type, value);
  } finally {
    jobs.delete(job);
    job.stop();
  }
}

function save(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  urls.add(link.href);
  link.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(link.href);
    urls.delete(link.href);
  }, 60_000);
  say(`Download started: ${name}. Your ${entries.length > 1 ? 'files are' : 'original is'} unchanged.`);
}

// ---- Compress ----

const compare = comparison(() => say('Could not show this page.', true));
let merged: Document | undefined;
let output: View | undefined;
let result: Compressed | undefined;
let best: number | undefined;
let sizes = new Map<number, { dpi: number; size: number; exact: boolean }>();
let loaded = false;
let running = false;
let runs = 0;

const limit = () => (Number(input('limit').value) || 0) * 1e6;

async function original(): Promise<Document> {
  if (untouched()) return { view: entries[0].view!, size: entries[0].file.size, notes: [] };
  if (merged) return merged;
  const run = runs;
  const value = await request(items);
  if (run !== runs) throw new DOMException('Stopped', 'AbortError');
  const { bytes: data, notes } = await once('assemble', value);
  if (run !== runs) throw new DOMException('Stopped', 'AbortError');
  const size = data.length;
  const view = await openView(data, value.lock?.password);
  if (run !== runs) {
    void view.loadingTask.destroy();
    throw new DOMException('Stopped', 'AbortError');
  }
  return merged = { view, size, notes };
}

function outcome(headline = '', verdict = '', good = true, savings = '', changes = '') {
  id('headline').textContent = headline;
  id('verdict').textContent = verdict;
  id('verdict').className = good ? 'fits' : 'over';
  id('savings').textContent = savings;
  id('changes').textContent = changes;
}

function busy(title: string) {
  running = true;
  outcome();
  id('quality').hidden = true;
  for (const name of ['download', 'retry', 'to-split', 'another']) id(name).hidden = true;
  id('working').hidden = false;
  id('working-title').textContent = title;
  id('progress').removeAttribute('value');
  id('progress-text').textContent = '';
}

// Messages from opening files stay until the visitor does something.
function again(choice?: Choice) {
  say();
  void compress(choice);
}

async function compress(choice?: Choice) {
  const run = ++runs;
  if (running) {
    compressor.stop();
    loaded = false;
  }
  const target = limit();
  busy(choice ? 'Compressing' : 'Finding the sharpest copy that fits');
  if (!choice && !(target > 0)) {
    result = undefined;
    running = false;
    id('working').hidden = true;
    return outcome('', 'Enter a size limit.', false);
  }
  let keepWorker = false;
  try {
    const before = await original();
    if (run !== runs) return;
    compare.show(before.view);
    if (before.notes.length) say(before.notes.join(' '));
    if (!choice && before.size <= target) {
      const single = untouched();
      running = false;
      id('working').hidden = true;
      result = undefined;
      outcome(single ? 'Keep your original' : bytes(before.size), 'It already fits your limit.', true, `${bytes(before.size)} of ${bytes(target)}`, 'Set a lower limit if you need a smaller copy.');
      return offer();
    }
    if (!loaded) {
      const value = await request(untouched() ? null : items);
      if (run !== runs) return;
      await compressor.ask('load', value);
      if (run !== runs) return;
      loaded = true;
      sizes = new Map();
      best = undefined;
    }
    keepWorker = true;
    const next = await compressor.ask('compress', choice ?? { limit: target }, (label, done, total) => {
      if (run !== runs) return;
      id('progress').setAttribute('value', String(done / Math.max(total, done)));
      id('progress-text').textContent = label === 'Compressing images' ? `Image ${done} of ${total}` : label;
    });
    if (run !== runs) return;
    const view = await openView(next.bytes.slice(), lock(items)?.password);
    if (run !== runs) return void view.loadingTask.destroy();
    void output?.loadingTask.destroy();
    output = view;
    result = next;
    if (!choice) best = next.level;
    for (const { level, dpi, size } of next.options) if (!sizes.get(level)?.exact) sizes.set(level, { dpi, size, exact: false });
    sizes.set(next.level, { dpi: next.dpi, size: next.bytes.length, exact: true });
    running = false;
    id('working').hidden = true;
    showResult(before);
  } catch (error) {
    if (run !== runs || stopped(error)) return;
    running = loaded = false;
    compressor.stop();
    id('working').hidden = true;
    outcome('', keepWorker ? 'Compressing stopped. This device may be short of memory, or the file may be damaged.' : 'This file uses features this tool can’t edit safely.', false, 'Your original is unchanged.');
    id('retry').hidden = false;
  }
}

function showResult(before: Document) {
  const { bytes: data, level, dpi, changed: images, left, original: from } = result!;
  const target = limit();
  const single = untouched();
  const kept = left ? ` ${count(left, 'image')} in other formats ${left === 1 ? 'stays' : 'stay'} as ${left === 1 ? 'it is' : 'they are'}.` : '';
  showOptions(before.size);
  if (data.length > before.size * 0.98) {
    result = undefined;
    compare.show(before.view);
    outcome(single ? 'Keep your original' : bytes(before.size), 'It’s already compact.', before.size <= target,
      `Compressing it saved almost nothing: ${bytes(before.size)} before, ${bytes(data.length)} after.`,
      images ? 'Its images are already small for their size on the page.' : 'It has no photos or scans that this tool can shrink.' + kept);
    if (before.size > target) id('verdict').textContent = `It’s already compact, but ${bytes(before.size - target)} over your limit.`;
    return offer(before.size > target);
  }
  compare.show(before.view, output);
  id('after-label').textContent = dpi + ' dpi';
  const over = data.length - target;
  const lowest = level === 0 ? ', even at the smallest size' : '';
  outcome(bytes(data.length), over > 0 ? `${bytes(over)} over your limit${lowest}` : `Fits, with ${bytes(-over)} to spare`, over <= 0,
    `${Math.round((1 - data.length / before.size) * 100)}% smaller than ${bytes(before.size)}`,
    `${count(images, 'image')} ${from > dpi ? `reduced from up to ${from} to ${dpi} dpi` : 'saved as smaller JPEGs'}. Text, links and form fields stay.${kept}`);
  offer(over > 0);
}

function offer(over = false) {
  const download = button('download');
  const single = untouched();
  download.hidden = !result && single;
  download.textContent = over ? 'Download anyway' : result ? `Download ${bytes(result.bytes.length)} copy` : 'Download';
  download.classList.toggle('primary', !over);
  id('to-split').hidden = !over || items.length < 2 || entries.some(fixed);
  id('another').hidden = Boolean(result) || !single;
}

function showOptions(before: number) {
  const names = new Map([[1, 'Sharper'], [0.25, 'Smaller'], [0, 'Smallest']]);
  const list = [...sizes].filter(([level, { size }]) => (names.has(level) || level === best) && (size < before * 0.98 || level === result!.level))
    .sort(([a], [b]) => b - a);
  id('quality').hidden = list.length < 2;
  id('options').replaceChildren(...list.map(([level, { dpi, size, exact }]) => {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'quality';
    radio.checked = level === result!.level;
    radio.addEventListener('change', () => again({ level }));
    const small = (text: string) => Object.assign(document.createElement('small'), { textContent: text });
    const title = document.createElement('span');
    title.append((names.get(level) ?? 'Best fit') + ' ', small(dpi + ' dpi'));
    const value = document.createElement('span');
    const fits = size <= limit();
    const verdict = small(fits ? 'fits' : 'too big');
    verdict.className = fits ? 'fits' : 'over';
    value.append(exact ? '' : small('about '), Object.assign(document.createElement('strong'), { textContent: bytes(size) }), ' ', verdict);
    label.append(radio, title, value);
    return label;
  }));
}

input('limit').addEventListener('change', () => { if (entries.length) again(); });
button('retry').addEventListener('click', () => again());
button('cancel').addEventListener('click', () => {
  runs++;
  running = loaded = false;
  compressor.stop();
  for (const job of jobs) job.stop();
  id('working').hidden = true;
  outcome('Cancelled', '', true, 'Your file is still open and unchanged.');
  id('retry').hidden = false;
  button('retry').focus();
});
button('download').addEventListener('click', () => {
  if (result) save(new Blob([result.bytes], { type: 'application/pdf' }), stem() + '-compressed.pdf');
  else void exportPages(items, stem() + '-combined.pdf');
});

// ---- Pages ----

const grid = cards(id('cards'), (chosen, extend) => {
  input('range').value = '';
  if (extend && anchor !== undefined) {
    const [from, to] = [items.findIndex(item => item.id === anchor), items.findIndex(item => item.id === chosen)].sort((a, b) => a - b);
    for (const item of items.slice(Math.max(0, from), to + 1)) selected.add(item.id);
  } else {
    if (!selected.delete(chosen)) selected.add(chosen);
    anchor = chosen;
  }
  showPages();
});

function showPages() {
  updateExtraction();
  const blocked = entries.some(fixed);
  const none = !selected.size || blocked;
  grid.show(items.map(item => {
    const { name, kind, view, image } = entries[item.source];
    return { ...item, view, image, label: kind !== 'pdf' ? name : (entries.length > 1 ? name.replace(/\.pdf$/i, '') + ' ' : '') + 'p' + (item.index + 1) };
  }), selected);
  for (const name of ['earlier', 'later', 'rotate', 'remove', 'extract']) button(name).disabled = none;
  for (const name of ['undo', 'reset']) button(name).disabled = !past.length;
  button('combine').disabled = button('divide').disabled = !items.length || blocked;
  button('add').disabled = blocked;
  button('combine').textContent = 'Download ' + count(items.length, 'page');
  id('selection').textContent = blocked ? 'The author doesn’t allow changes to these pages.' :
    selected.size ? count(selected.size, 'page') + ' selected' : 'Select pages to move, rotate or remove them.';
}

function edit(next: Item[]) {
  past.push(items);
  items = next;
  finishEdit();
}
function finishEdit() {
  input('range').value = '';
  anchor = undefined;
  const left = new Set(items.map(item => item.id));
  selected = new Set([...selected].filter(id => left.has(id)));
  changed();
  say();
  show();
}
function move(by: 1 | -1) {
  const next = [...items];
  const order = next.map((_, i) => i);
  if (by > 0) order.reverse();
  const picked = (i: number) => next[i] && selected.has(next[i].id);
  for (const i of order) if (picked(i) && next[i + by] && !picked(i + by)) [next[i], next[i + by]] = [next[i + by], next[i]];
  if (next.some((item, i) => item !== items[i])) edit(next);
}
button('earlier').addEventListener('click', () => move(-1));
button('later').addEventListener('click', () => move(1));
button('rotate').addEventListener('click', () => edit(items.map(item => selected.has(item.id) ? { ...item, turn: (item.turn + 90) % 360 } : item)));
button('remove').addEventListener('click', () => {
  edit(items.filter(item => !selected.has(item.id)));
  button('undo').focus();
});
button('undo').addEventListener('click', () => {
  items = past.pop()!;
  finishEdit();
  if (!past.length) id('cards').querySelector('button')?.focus();
});
button('reset').addEventListener('click', () => {
  items = start;
  past = [];
  finishEdit();
  id('cards').querySelector('button')?.focus();
});
input('range').addEventListener('change', () => {
  const value = input('range').value;
  const chosen = value.trim() ? parsePages(value, items.length) : [];
  anchor = undefined;
  selected = new Set((chosen ?? []).map(i => items[i].id));
  if (!chosen) say('Enter page numbers such as 1, 4-6.', true);
  else say();
  showPages();
});

let exporting = false;
async function exporter(work: (turn: number) => Promise<void>) {
  if (exporting) return say('Wait for the current download to finish.', true);
  exporting = true;
  const turn = session;
  try {
    await work(turn);
  } catch (error) {
    if (turn === session && !stopped(error)) say('Could not create this file. It may use features this tool can’t edit safely.', true);
  } finally {
    if (turn === session) exporting = false;
  }
}

const exportPages = (pages: Item[], name: string) => exporter(async turn => {
  say('Making your PDF…');
  const { bytes: data, notes } = await once('assemble', await request(pages));
  if (turn !== session) return;
  save(new Blob([data], { type: 'application/pdf' }), name);
  if (notes.length) say(id('feedback').textContent + ' ' + notes.join(' '));
});
button('combine').addEventListener('click', () => void exportPages(items, stem() + (entries.length > 1 ? '-combined.pdf' : '-edited.pdf')));
button('extract').addEventListener('click', () => void exportPages(items.filter(item => selected.has(item.id)), stem() + '-pages.pdf'));
button('divide').addEventListener('click', () => void exporter(async turn => {
  const every = Math.floor(Number(input('every').value));
  if (!(every >= 1)) return say('Enter how many pages each file should have.', true);
  const parts = Array.from({ length: Math.ceil(items.length / every) }, (_, i) => items.slice(i * every, (i + 1) * every));
  if (parts.length < 2) return say(`There are only ${count(items.length, 'page')}, so this would make one file.`, true);
  const files: Record<string, Uint8Array> = {};
  const all = [...items];
  const notes = new Set<string>();
  for (const [i, part] of parts.entries()) {
    say(`Making file ${i + 1} of ${parts.length}…`);
    const made = await once('assemble', await request(part));
    if (turn !== session) return;
    const from = all.indexOf(part[0]) + 1;
    files[`${stem()}-${String(from).padStart(String(all.length).length, '0')}${part.length > 1 ? '-' + (from + part.length - 1) : ''}.pdf`] = made.bytes;
    for (const note of made.notes) notes.add(note);
  }
  save(new Blob([zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), stem() + '-split.zip');
  if (notes.size) say(id('feedback').textContent + ' ' + [...notes].join(' '));
}));

// ---- Extract ----

const format = id<HTMLSelectElement>('extract-format');
const preview = id<HTMLTextAreaElement>('extract-preview');
const extraction = id('extract-status');
let task: AbortController | undefined;
let images: File[] = [];

export function extractedImages() {
  return images.slice();
}

function clearExtraction() {
  task?.abort();
  task = undefined;
  preview.value = '';
  images = [];
  extraction.textContent = '';
  id('stop-extract').hidden = id('extracted-text').hidden = id('extracted-images').hidden = true;
}

function updateExtraction() {
  clearExtraction();
  const chosen = selected.size ? items.filter(item => selected.has(item.id)) : items;
  let issue = '';
  if (input('range').value.trim() && !selected.size) issue = 'Check the page range first.';
  else if (chosen.some(item => entries[item.source].limits?.copying === false)) issue = 'The author doesn’t allow copying from these pages.';
  else if (chosen.some(item => entries[item.source].password) && input('keep-password').checked) {
    issue = 'Extraction cannot keep the password. Only continue if you intend to save an unprotected copy.';
  }
  const action = button('start-extract');
  action.textContent = 'Extract from ' + (selected.size ? 'selected pages' : 'all pages');
  action.disabled = !chosen.length || !!issue;
  extraction.textContent = issue;
}

format.addEventListener('change', updateExtraction);
button('stop-extract').addEventListener('click', () => {
  updateExtraction();
  extraction.textContent = 'Extraction cancelled.';
  button('start-extract').focus();
});

button('start-extract').addEventListener('click', () => {
  updateExtraction();
  if (button('start-extract').disabled) return;
  const controller = task = new AbortController();
  const { signal } = controller;
  const mode = format.value as Format;
  const pages = items.flatMap((item, i) => !selected.size || selected.has(item.id) ? [i] : []);
  button('start-extract').disabled = true;
  id('stop-extract').hidden = false;
  extraction.textContent = 'Preparing pages…';
  void (async () => {
    try {
      const { view } = await original();
      const result = await extract(view, pages, mode, signal, done => {
        extraction.textContent = 'Reading page ' + done + ' of ' + pages.length + '…';
      });
      if (signal.aborted) return;
      preview.value = result.text;
      images = result.files;
      id('extracted-text').hidden = !result.text;
      id('extracted-images').hidden = !images.length;
      button('save-images').textContent = images.length > 1 ? 'Download ZIP' : 'Download PNG';
      extraction.textContent = images.length
        ? count(images.length, 'image') + ' ready · ' + bytes(images.reduce((sum, image) => sum + image.size, 0))
        : count(result.text.length, 'character') + ' ready. Check the reading order, especially in columns and tables.';
    } catch (error) {
      if (!signal.aborted) extraction.textContent = error instanceof ExtractionError ? error.message : 'Extraction stopped. Try a smaller selection.';
    } finally {
      if (!signal.aborted) {
        task = undefined;
        button('start-extract').disabled = false;
        id('stop-extract').hidden = true;
      }
    }
  })();
});

button('save-text').addEventListener('click', () => save(new Blob([preview.value], { type: 'text/plain;charset=utf-8' }), stem() + '.txt'));
button('save-images').addEventListener('click', () => void exporter(async turn => {
  const batch = images;
  if (batch.length === 1) return save(batch[0], stem() + '-' + batch[0].name);
  const files: Record<string, Uint8Array> = {};
  for (const file of batch) {
    files[file.name] = new Uint8Array(await file.arrayBuffer());
    if (turn !== session || images !== batch) return;
  }
  save(new Blob([zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), stem() + '-' + format.value + '.zip');
}));
