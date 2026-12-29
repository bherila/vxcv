import './spreadsheet.css';
import { byId, status } from './lib/ui.ts';
import { openIn, receive } from './lib/transfer.ts';
import type { Request, Result } from './lib/spreadsheet-worker.ts';
import type { Format } from './lib/spreadsheet.ts';

const button = (id: string) => byId<HTMLButtonElement>(id);
const input = (id: string) => byId<HTMLInputElement>(id);
const filter = input('filter-rows');
const column = byId<HTMLSelectElement>('column');
const header = input('header');
const unique = input('unique');
const download = button('download');
const choices = byId('choices');
const grid = byId('grid');
const sources: Result<'add'> = [];
const urls = new Set<string>();
let sort = '';
let descending = false;
let offset = 0;
let timer = 0;
let revision = 0;
let worker: Worker | undefined;
let loading = false;
let saving = false;
let ready = false;

let id = 0;
const pending = new Map<number, { resolve(value: never): void; reject(error: Error): void }>();
function ask<K extends Request['type']>(type: K, value: Extract<Request, { type: K }>['input']): Promise<Result<K>> {
  if (!worker) {
    worker = new Worker(new URL('./lib/spreadsheet-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({data}) => {
      const found = pending.get(data.id);
      if (data.error) found?.reject(new Error(data.error));
      else found?.resolve(data.value as never);
      pending.delete(data.id);
    };
    worker.onerror = event => {
      event.preventDefault();
      clear();
      status('The spreadsheet worker stopped. Try a smaller file.', true);
    };
  }
  return new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    worker!.postMessage({ id, type, input: value });
  });
}

function showProgress() {
  download.disabled = saving || loading || !ready;
  button('open').disabled = loading;
  button('clear').hidden = !sources.length && !loading;
  byId('welcome').hidden = !!sources.length;
  byId('work').hidden = !sources.length;
  button('open').textContent = sources.length ? 'Add files…' : 'Choose files…';
}

async function add(files: File[]) {
  if (loading || !files.length) return;
  loading = true;
  showProgress();
  status('Opening files…');
  const result = ask('add', files);
  const session = worker;
  try {
    const added = await result;
    for (const sheet of added) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !sources.length;
      box.value = String(sources.length);
      const label = document.createElement('label');
      label.append(box, sheet.title);
      choices.append(label);
      sources.push(sheet);
    }
    loading = false;
    showProgress();
    view();
    if (sources.length > 1) status('Select the sheets you want to combine.');
  } catch (error) {
    if (!loading || session !== worker) return;
    loading = false;
    showProgress();
    status((error as Error).message, true);
  }
}

function render({columns, rows, count, input: total, removed, offset: start}: Result<'view'>) {
  byId('summary').textContent = count.toLocaleString() + ' of ' + total.toLocaleString() + ' rows' +
    (removed ? ' · ' + removed.toLocaleString() + ' duplicates removed' : '');
  const selected = column.value;
  column.replaceChildren(new Option('All columns', ''), ...columns.map(name => new Option(name, name)));
  if (columns.includes(selected)) column.value = selected;
  const heading = byId('heading');
  const focused = document.activeElement?.closest<HTMLTableCellElement>('#heading th')?.cellIndex;
  heading.replaceChildren(...columns.map(name => {
    const th = document.createElement('th');
    th.scope = 'col';
    if (sort === name) th.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    const arrow = document.createElement('span');
    arrow.ariaHidden = 'true';
    arrow.textContent = sort === name ? descending ? ' ↓' : ' ↑' : ' ↕';
    toggle.append(name, arrow);
    toggle.onclick = () => {
      const same = sort === name;
      sort = same && descending ? '' : name;
      descending = same && !descending;
      view();
    };
    th.append(toggle);
    return th;
  }));
  if (focused !== undefined) heading.querySelectorAll('button')[focused]?.focus({ preventScroll: true });
  byId('rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    for (const value of row) tr.insertCell().textContent = value;
    return tr;
  }));
  grid.scrollTop = 0;
  grid.hidden = !count;
  offset = start;
  byId('pages').hidden = count <= 50;
  byId('position').textContent = (offset + 1) + '–' + (offset + rows.length);
  button('previous').disabled = !offset;
  button('next').disabled = offset + rows.length >= count;
  ready = !!count;
  showProgress();
}

function view(start = 0, delay = 0) {
  window.clearTimeout(timer);
  const version = ++revision;
  ready = false;
  showProgress();
  if (!loading && !saving) status();
  const selected = [...choices.querySelectorAll<HTMLInputElement>('input:checked')].map(box => Number(box.value));
  byId('formula').hidden = !selected.some(i => sources[i].formulas);
  byId('alignment').textContent = header.checked
    ? 'Columns with the same name line up across sheets. Blank and repeated names get unique labels.'
    : 'Columns line up by position. Generated column names appear in the export.';
  if (!selected.length) {
    grid.hidden = byId('pages').hidden = true;
    byId('summary').textContent = 'Select at least one sheet.';
    return;
  }
  timer = window.setTimeout(async () => {
    const query = { filter: filter.value, column: column.value, sort, descending, unique: unique.checked };
    try {
      const result = await ask('view', { selected, header: header.checked, query, offset: start });
      if (version === revision) render(result);
    } catch (error) {
      if (version !== revision) return;
      grid.hidden = byId('pages').hidden = true;
      byId('summary').textContent = (error as Error).message;
    }
  }, delay);
}

function reset() {
  sort = filter.value = column.value = '';
  descending = unique.checked = false;
}

function clear() {
  revision++;
  window.clearTimeout(timer);
  worker?.terminate();
  worker = undefined;
  for (const job of pending.values()) job.reject(new Error('Session cleared.'));
  pending.clear();
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
  sources.length = 0;
  for (const id of ['choices', 'rows', 'heading', 'summary']) byId(id).replaceChildren();
  column.replaceChildren(new Option('All columns', ''));
  header.checked = true;
  ready = loading = saving = false;
  reset();
  showProgress();
  status();
  button('open').focus();
}

button('open').onclick = () => input('files').click();
input('files').onchange = () => {
  void add([...input('files').files ?? []]);
  input('files').value = '';
};
const root = document.querySelector('main')!;
root.ondragover = event => event.preventDefault();
root.ondrop = event => {
  event.preventDefault();
  void add([...event.dataTransfer?.files ?? []]);
};
button('clear').onclick = clear;
for (const control of [choices, header]) control.onchange = () => {
  status();
  reset();
  view();
};
column.onchange = unique.onchange = () => view();
filter.oninput = () => view(0, 130);
button('reset').onclick = () => {
  reset();
  view();
};
button('previous').onclick = () => view(Math.max(0, offset - 50));
button('next').onclick = () => view(offset + 50);

download.onclick = async () => {
  const format = byId<HTMLSelectElement>('format').value as Format;
  const version = revision;
  const session = worker;
  saving = true;
  showProgress();
  status('Preparing your table…');
  try {
    const blob = await ask('save', format);
    if (version !== revision) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    urls.add(link.href);
    link.download = 'table.' + format;
    link.click();
    window.setTimeout(() => {
      URL.revokeObjectURL(link.href);
      urls.delete(link.href);
    }, 60_000);
    status('Downloaded ' + link.download + '.');
  } catch (error) {
    if (version === revision) status((error as Error).message, true);
  } finally {
    if (session === worker) {
      saving = false;
      if (version !== revision) status('The table changed. Download the new result.');
      showProgress();
    }
  }
};
openIn(download, ['csv', 'text'], async () => {
  if (download.disabled) throw new Error('Wait for a table with matching rows.');
  const version = revision;
  const text = await (await ask('save', 'csv')).text();
  if (version !== revision) throw new Error('The table changed. Try again.');
  return { text };
});
receive(({files, text}) => void add(files ?? [new File([text ?? ''], 'table.csv')]));
