import './regex.css';
import { EditorState, RangeSetBuilder, StateEffect, Transaction, type Text } from '@codemirror/state';
import { Decoration, EditorView, lineNumbers, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { editor } from './lib/editor.ts';
import { regexClient } from './lib/regex-client.ts';
import { exportLimit, matchLimit, oneLine } from './lib/regex-search.ts';
import { columnNames, firstMatch, flagChoices, paint, parseLiteral, patternError, tokenize } from './lib/regex.ts';
import { openIn, receive } from './lib/transfer.ts';
import { byId, status } from './lib/ui.ts';
import { virtualRows } from './lib/virtual-rows.ts';

const maxBytes = 200 * 1024 * 1024;
const chunk = 128; // matches whose groups are requested together
const palette = 5;
const tint = (group: number) => 'g' + ((group - 1) % palette + 1);
const show = (value: number) => value.toLocaleString();

const summary = byId('summary');
const group = byId<HTMLSelectElement>('group');
const unique = byId<HTMLInputElement>('unique');
const button = (id: string) => byId<HTMLButtonElement>(id);

// The results keep the text they came from. Editing never shifts their cells.
type Results = {
  doc: Text;
  columns: string[];
  offsets: Uint32Array;
  count: number;
  done: boolean;
  spans: Map<number, Int32Array | null>;
  rows: Uint32Array | null;
};
let results: Results | undefined;
let next: Pick<Results, 'doc' | 'columns'> | undefined;
let flags = 'm';
let current = 0;
let listing = false;
let timer = 0;
let waiting = 0;
let fileName = '';
let fileVersion = 0;
let exporting = false;

function groupSpans(match: number) {
  if (!results?.columns.length) return;
  const at = Math.floor(match / chunk);
  const spans = results.spans.get(at);
  if (spans) {
    const size = results.columns.length * 2;
    return spans.subarray((match % chunk) * size, (match % chunk + 1) * size);
  }
  // While a newer search waits, the worker no longer holds these matches.
  if (spans === undefined && !next && (results.done || (at + 1) * chunk <= results.count)) {
    if (results.spans.size > 400) results.spans.clear();
    results.spans.set(at, null);
    client.spans(at * chunk, Math.min(results.count, (at + 1) * chunk));
  }
}

// ---- Pattern ----

const mark = (name: string) => Decoration.mark({ class: name });

// Marks move with the text on edits. They are rebuilt when due, unless build
// has nothing newer to show.
function decorations(build: (view: EditorView) => DecorationSet | undefined, due: (update: ViewUpdate) => boolean) {
  return ViewPlugin.define(view => ({
    set: build(view) ?? Decoration.none,
    update(update: ViewUpdate) {
      if (update.docChanged) this.set = this.set.map(update.changes);
      if (due(update)) this.set = build(update.view) ?? this.set;
    },
  }), { decorations: plugin => plugin.set });
}

const syntax = decorations(view => {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to, kind, group } of tokenize(view.state.doc.toString()).tokens) {
    if (kind !== 'plain') builder.add(from, to, mark(kind + (group ? ' ' + tint(group) : '')));
  }
  return builder.finish();
}, update => update.docChanged);

const pattern = editor(byId('pattern'), 'Pattern', String.raw`(?<name>\w+)=(?<value>\d+)`, [
  syntax,
  EditorView.lineWrapping,
  EditorState.transactionFilter.of(transaction => {
    if (transaction.newDoc.lines === 1) return transaction;
    const breaks = [];
    for (let line = 1; line < transaction.newDoc.lines; line++) {
      const { to } = transaction.newDoc.line(line);
      breaks.push({ from: to, to: to + 1 });
    }
    return [transaction, { changes: breaks, sequential: true }];
  }),
  EditorView.domEventHandlers({
    paste(event, view) {
      const { from, to } = view.state.selection.main;
      if (from !== 0 || to !== view.state.doc.length) return false;
      const literal = parseLiteral(event.clipboardData?.getData('text/plain') ?? '');
      if (!literal) return false;
      setFlags(literal.flags);
      view.dispatch({
        changes: { from, to, insert: literal.source },
        selection: { anchor: literal.source.length },
        annotations: Transaction.userEvent.of('input.paste'),
      });
      return true;
    },
  }),
  EditorView.updateListener.of(update => {
    if (update.docChanged) schedule(true);
  }),
  EditorView.theme({
    '.cm-content': { padding: '9px 0' },
    '.cm-line': { padding: '0 1px' },
    '.special': { color: 'var(--text-muted)', fontWeight: '700' },
    '.bad': { color: 'light-dark(#ad1c38, #ff9da9)', textDecoration: 'underline wavy' },
    ...Object.fromEntries(Array.from({ length: palette }, (_, i) => ['.special.g' + (i + 1), { color: `var(--g${i + 1})` }])),
  }),
]);

function setFlags(value: string) {
  flags = value;
  byId('flags').textContent = 'g' + flags;
  for (const toggle of document.querySelectorAll<HTMLButtonElement>('[data-flag]')) {
    toggle.ariaPressed = String(flags.includes(toggle.dataset.flag!));
  }
}

// ---- Test text ----

const repaint = StateEffect.define<null>();

const highlight = decorations(view => {
  const builder = new RangeSetBuilder<Decoration>();
  if (!results) return Decoration.none;
  if (results.doc !== view.state.doc) return;
  const { offsets, count } = results;
  for (const { from, to } of view.visibleRanges) {
    const first = firstMatch(offsets, count, from);
    let last = first;
    while (last < count && offsets[last * 2] < to) last++;
    for (const run of paint(from, to, first, last, offsets, groupSpans)) {
      builder.add(run.from, run.to, mark('match' + (run.match % 2 ? ' odd' : '') +
        (run.match === current ? ' current' : '') + (run.group ? ' ' + tint(run.group) : '')));
    }
  }
  return builder.finish();
}, update => update.transactions.some(transaction => transaction.effects.some(effect => effect.is(repaint))) ||
  update.viewportChanged);

const text = editor(byId('text'), 'Test text', 'Paste text, or open or drop a file…', [
  highlight,
  lineNumbers({ formatNumber: show }),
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
    fileVersion++;
    client.edit(update.changes);
    fileName = '';
    schedule();
  }),
  EditorView.theme({
    '.match': { '--tint': 'var(--accent)', padding: '2px 0', background: 'color-mix(in srgb, var(--tint) 13%, transparent)' },
    '.match.odd': { background: 'color-mix(in srgb, var(--tint) 20%, transparent)' },
    '.match.current': { background: 'color-mix(in srgb, var(--tint) 38%, transparent)' },
    ...Object.fromEntries(Array.from({ length: palette }, (_, i) =>
      ['.match.g' + (i + 1), { '--tint': `var(--g${i + 1})`, boxShadow: 'inset 0 -2px var(--tint)' }])),
  }),
]);

// The numbered gutter scrolls with the editor. Allow keyboard panning of the whole region.
text.view.scrollDOM.tabIndex = 0;
text.view.scrollDOM.setAttribute('role', 'region');
text.view.scrollDOM.setAttribute('aria-label', 'Test text and line numbers');

async function openFile(file: File) {
  const version = ++fileVersion;
  if (file.size > maxBytes) return status('Choose a file up to 200 MB.', true);
  status('Opening ' + file.name + '…');
  try {
    const content = await file.text();
    if (version !== fileVersion) return;
    load(content);
    fileName = file.name;
    measure();
    status();
  } catch {
    if (version === fileVersion) status('Could not read this file.', true);
  }
}

function load(content: string) {
  client.replace();
  fileName = '';
  text.load(content);
  schedule(true);
}

function measure() {
  const { lines, length } = text.view.state.doc;
  byId('size').textContent = (fileName ? fileName + ' · ' : '') + show(length) + (length === 1 ? ' character · ' : ' characters · ') +
    show(lines) + (lines === 1 ? ' line' : ' lines');
}

// ---- Search ----

const client = regexClient({
  text: () => next!.doc.toString(),
  matches({ offsets, done, progress, capped }) {
    window.clearTimeout(waiting);
    if (next) {
      results = { ...next, offsets: new Uint32Array(Math.max(1024, offsets.length)), count: 0, done, spans: new Map(), rows: null };
      next = undefined;
      showColumns();
    }
    if (!results) return;
    const used = results.count * 2;
    if (used + offsets.length > results.offsets.length) {
      const larger = new Uint32Array(Math.max(used + offsets.length, results.offsets.length * 2));
      larger.set(results.offsets.subarray(0, used));
      results.offsets = larger;
    }
    results.offsets.set(offsets, used);
    results.count += offsets.length / 2;
    results.done = done;
    const total = show(results.count) + (results.count === 1 ? ' match' : ' matches');
    byId('scan').hidden = done;
    byId<HTMLProgressElement>('progress').value = progress;
    byId('progress-text').textContent = Math.floor(progress * 100) + '% · ' + total + ' so far';
    summary.textContent = !done ? 'Searching…' : capped ? 'First ' + show(matchLimit) + ' matches' :
      progress < 1 ? total + ' before you stopped' : total;
    if (done) {
      current = Math.min(current, Math.max(0, results.count - 1));
      void findUnique();
    }
    update();
  },
  spans(from, spans) {
    results?.spans.set(from / chunk, spans);
    update();
  },
  failed(message) {
    reset(message, true);
  },
});

function reset(message: string, error = false) {
  window.clearTimeout(waiting);
  results = next = undefined;
  byId('scan').hidden = true;
  summary.textContent = message;
  summary.classList.toggle('error', error);
  byId('empty').textContent = error ? 'Results appear here when the search works.' : 'Matches appear here.';
  update();
}

function schedule(fresh = false) {
  if (fresh) current = 0;
  measure();
  status();
  button('copy').disabled = button('download').disabled = true;
  window.clearTimeout(timer);
  timer = window.setTimeout(search, text.view.state.doc.length > 5_000_000 ? 400 : 120);
}

function search() {
  timer = 0;
  const source = pattern.view.state.doc.toString();
  const error = source && patternError(source, flags);
  byId('pattern-field').classList.toggle('invalid', Boolean(error));
  if (!source || error) {
    client.cancel();
    return reset(error || 'Enter a pattern.', Boolean(error));
  }
  summary.classList.remove('error');
  byId('empty').textContent = 'No matches. Edit the pattern or the text.';
  next = { doc: text.view.state.doc, columns: columnNames(tokenize(source).names) };
  client.scan(source, flags);
  // Offer Stop even when the worker is too busy to report progress.
  window.clearTimeout(waiting);
  waiting = window.setTimeout(() => {
    summary.textContent = 'Searching…';
    byId('progress-text').textContent = '';
    byId('progress').removeAttribute('value');
    byId('scan').hidden = false;
  }, 300);
}

// ---- Results ----

const matchAt = (row: number) => listing && results?.rows ? results.rows[row] : row;

const rows = virtualRows(byId('results'), {
  get total() { return !results ? 0 : listing && results.rows ? results.rows.length : results.count; },
  current: row => matchAt(row) === current,
  cell(row, column) {
    if (!results) return '';
    const match = matchAt(row);
    let start = results.offsets[match * 2];
    let end = results.offsets[match * 2 + 1];
    if (!column) return show(results.doc.lineAt(start).number);
    const wanted = listing ? Number(group.value) : results.columns.length ? column : 0;
    if (wanted) {
      const spans = groupSpans(match);
      if (!spans) return '…';
      [start, end] = spans.subarray(wanted * 2 - 2, wanted * 2);
      if (start < 0) return '';
    }
    const value = oneLine(results.doc.sliceString(start, Math.min(end, start + 200)));
    return end - start > 200 ? value + '…' : value;
  },
}, row => {
  go(matchAt(row));
  byId('text').scrollIntoView({ block: 'nearest' });
});

function showColumns() {
  const names = results?.columns ?? [];
  const picked = group.value;
  group.replaceChildren(new Option('Full match', '0'), ...names.map((name, i) => new Option(name, String(i + 1))));
  group.value = Number(picked) <= names.length ? picked : '0';
  const header = (name: string, index: number) => {
    const label = document.createElement('span');
    if (index) {
      const badge = document.createElement('b');
      badge.className = tint(index);
      badge.textContent = String(index);
      label.append(badge);
    }
    label.append(name);
    return label;
  };
  rows.columns([header('Line', 0), ...(listing ? [header(group.selectedOptions[0].text, 0)] :
    names.length ? names.map((name, i) => header(name, i + 1)) : [header('match', 0)])]);
}

function updateExport() {
  // Repaints from the previous scan can arrive during the edit debounce.
  const filtering = listing && unique.checked && !results?.rows;
  button('copy').disabled = button('download').disabled =
    exporting || Boolean(timer || next) || !results?.done || !results.count || filtering;
}

function update() {
  const count = results?.count ?? 0;
  const listed = listing && results?.rows ? results.rows.length : count;
  byId('empty').hidden = count > 0;
  byId('results').querySelector('table')!.hidden = !count;
  byId('position').textContent = (count ? show(current + 1) : '0') + ' of ' + show(count);
  byId('list-count').textContent = show(listed) + (listed === 1 ? ' line' : ' lines');
  button('previous').disabled = button('next').disabled = !count;
  updateExport();
  text.view.dispatch({ effects: repaint.of(null) });
  rows.refresh();
}

function go(match: number) {
  if (!results || results.doc !== text.view.state.doc) return;
  current = match;
  update();
  const start = results.offsets[match * 2];
  text.view.dispatch({ selection: { anchor: start }, effects: EditorView.scrollIntoView(start, { y: 'center' }) });
  const row = listing && results.rows ? results.rows.indexOf(match) : match;
  if (row >= 0) rows.reveal(row);
}

async function findUnique() {
  const active = results;
  if (active) active.rows = null;
  showColumns();
  update();
  if (active?.done && !next && listing && unique.checked) {
    const wanted = Number(group.value);
    const found = await client.unique(wanted);
    if (active !== results || !found || !listing || !unique.checked || wanted !== Number(group.value)) return;
    active.rows = found;
    update();
  }
}

function setView(list: boolean) {
  listing = list;
  button('show-table').ariaPressed = String(!list);
  button('show-list').ariaPressed = String(list);
  byId('table-options').hidden = list;
  byId('list-options').hidden = !list;
  button('copy').textContent = list ? 'Copy list' : 'Copy CSV';
  void findUnique();
}

const delimiter = () => {
  const { value } = byId<HTMLSelectElement>('delimiter');
  return value === 'tab' ? '\t' : value;
};

class ExportProblem extends Error {}

function exported() {
  const active = results!;
  exporting = true;
  updateExport();
  return client.export(listing
    ? { format: 'list', group: Number(group.value), rows: active.rows }
    : { format: 'csv', delimiter: delimiter(), header: !byId<HTMLInputElement>('header').checked ? null :
      active.columns.length ? active.columns : ['match'] }).then(blob => {
    if (blob === null) throw new ExportProblem('Export exceeds ' + exportLimit / 1024 / 1024 + ' MB. Narrow the pattern or use less text.');
    if (!blob || timer || next || results !== active) throw new ExportProblem('The text or pattern changed. Try again.');
    return blob;
  }).finally(() => {
    exporting = false;
    updateExport();
  });
}

async function save(copy: boolean) {
  const name = listing ? 'matches.txt' : delimiter() === '\t' ? 'matches.tsv' : 'matches.csv';
  status(copy ? 'Copying…' : 'Preparing the file…');
  const file = exported();
  try {
    if (copy) {
      // Safari needs the clipboard call to start during the click.
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': file })]);
      status('Copied.');
    } else {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await file);
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      status('Saved ' + name + '.');
    }
  } catch {
    const problem = await file.then(() => null, (error: unknown) => error);
    status(problem instanceof ExportProblem ? problem.message :
      copy ? 'Could not copy these results. Use Download.' : 'Could not save this file.', true);
  }
}

openIn(button('download'), ['csv', 'spreadsheet', 'diff', 'text', 'mask'], () =>
  button('download').disabled ? {} : exported().then(async blob => ({ text: await blob.text() })));
button('copy').addEventListener('click', () => void save(true));
button('download').addEventListener('click', () => void save(false));

// ---- Controls ----

for (const toggle of document.querySelectorAll<HTMLButtonElement>('[data-flag]')) {
  toggle.addEventListener('click', () => {
    const flag = toggle.dataset.flag!;
    setFlags(flagChoices.filter(choice => (choice === flag) !== flags.includes(choice)).join(''));
    schedule(true);
  });
}
const step = (by: number) => () => {
  if (results?.count) go((current + by + results.count) % results.count);
};
button('previous').addEventListener('click', step(-1));
button('next').addEventListener('click', step(1));
button('stop').addEventListener('click', client.stop);
button('show-table').addEventListener('click', () => setView(false));
button('show-list').addEventListener('click', () => setView(true));
for (const control of [group, unique]) control.addEventListener('change', () => void findUnique());
byId('pattern-label').addEventListener('click', () => pattern.view.focus());
byId('text-label').addEventListener('click', () => text.view.focus());

const file = byId<HTMLInputElement>('file');
button('open').addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  if (file.files?.[0]) void openFile(file.files[0]);
  file.value = '';
});
button('clear').addEventListener('click', () => {
  fileVersion++;
  load('');
  text.view.focus();
});

setFlags(flags);
showColumns();
measure();
receive(({ text = '' }) => load(text));
