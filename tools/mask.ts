import './mask.css';
import { EditorState, RangeSetBuilder, Transaction } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { editor } from './lib/editor.ts';
import type { Result } from './lib/mask.ts';
import type { Reply, Request } from './lib/mask-worker.ts';
import { fold } from './lib/private-details.ts';
import { firstMatch } from './lib/regex.ts';
import { openIn, receive } from './lib/transfer.ts';
import { byId, status } from './lib/ui.ts';

const limit = 10_000_000;
const button = (id: string) => byId<HTMLButtonElement>(id);
const switches = [...document.querySelectorAll<HTMLInputElement>('[data-kind]')];
const plural = (count: number, word: string) => count.toLocaleString() + ' ' + word + (count === 1 ? '' : 's');
const list = (items: string[]) => items.slice(0, 8).join(', ') + (items.length > 8 ? ' and ' + (items.length - 8).toLocaleString() + ' more' : '');

let phrases: string[] = [];
let held = 0;

// ---- Editors ----

function input(id: string, label: string, hint: string, changed: () => void) {
  const { view, load } = editor(byId(id), label, hint, [
    EditorView.lineWrapping,
    EditorView.updateListener.of(update => { if (update.docChanged) changed(); }),
  ]);
  byId(id + '-label').addEventListener('click', () => view.focus());
  return { view, load };
}

// Shows a result with its replaced parts marked. Only visible lines are drawn.
function output(id: string, label: string, hint: string) {
  let shown = '';
  let spans: Uint32Array = new Uint32Array();
  const mark = Decoration.mark({ class: 'swapped' });
  const paint = (view: EditorView) => {
    const builder = new RangeSetBuilder<Decoration>();
    for (const { from, to } of view.visibleRanges) {
      for (let i = firstMatch(spans, spans.length / 2, from) * 2; i < spans.length && spans[i] < to; i += 2) {
        builder.add(Math.max(from, spans[i]), Math.min(to, spans[i + 1]), mark);
      }
    }
    return builder.finish();
  };
  const { view, load } = editor(byId(id), label, hint, [
    EditorView.lineWrapping,
    EditorState.readOnly.of(true),
    EditorView.contentAttributes.of({ inputmode: 'none' }),
    ViewPlugin.define(view => ({
      set: paint(view),
      update(update: ViewUpdate) { if (update.transactions.length || update.viewportChanged) this.set = paint(update.view); },
    }), { decorations: plugin => plugin.set }),
    EditorView.theme({
      '.swapped': { borderRadius: '5px', padding: '1px 3px', background: 'color-mix(in srgb, var(--accent) 22%, var(--tile))' },
    }),
  ]);
  byId(id + '-label').addEventListener('click', () => view.focus());
  return {
    get text() { return shown; },
    show(result: Result) {
      // Replace only what differs, so the scroll position stays put.
      const { text } = result;
      let start = 0;
      let end = 0;
      const most = Math.min(shown.length, text.length);
      while (start < most && shown.charCodeAt(start) === text.charCodeAt(start)) start++;
      while (end < most - start && shown.charCodeAt(shown.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end++;
      spans = result.spans;
      const to = shown.length - end;
      const insert = text.slice(start, text.length - end);
      shown = text;
      if (insert.length > 50_000) {
        // CodeMirror draws all of a large insertion while the editor is off screen.
        const { scrollTop } = view.scrollDOM;
        load(text);
        view.scrollDOM.scrollTop = scrollTop;
      } else {
        view.dispatch({ changes: { from: start, to, insert }, annotations: Transaction.addToHistory.of(false) });
      }
    },
  };
}

// ---- Worker ----

// The worker alone holds the originals. Ending it forgets them.
let worker: Worker | undefined;

function send(request: Request) {
  worker ??= start();
  worker.postMessage(request);
}

function start() {
  const instance = new Worker(new URL('./lib/mask-worker.ts', import.meta.url), { type: 'module' });
  instance.addEventListener('error', () => status('Could not start masking. Reload this page to try again.', true));
  instance.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
    if (instance !== worker) return;
    if (data.type === 'failed') {
      (data.request === 'mask' ? masking : restoring).fail();
      status('This text could not be processed. Try less text.', true);
    } else if (data.type === 'restore') {
      restoring.done(() => showRestored(data.result));
    } else {
      masking.done(() => showMasked(data.result));
      restoreAgain();
    }
  });
  return instance;
}

// Sends one request at a time, and skips results that are already out of date.
// Copying stays blocked until the result matches the input.
function lane(source: EditorView, pane: string, buttons: () => HTMLButtonElement[], request: (text: string) => Request) {
  let fresh = true;
  let running = false;
  let timer = 0;
  function settle(empty: boolean) {
    byId(pane).ariaBusy = String(!fresh);
    for (const each of buttons()) each.disabled = !fresh || empty;
  }
  function run() {
    if (source.state.doc.length > limit) return status('Use up to ' + plural(limit, 'character') + ' at a time.', true);
    fresh = running = true;
    send(request(source.state.doc.toString()));
  }
  return {
    change(delay = source.state.doc.length > 1_000_000 ? 400 : 150) {
      fresh = false;
      settle(true);
      window.clearTimeout(timer);
      if (!running) timer = window.setTimeout(run, delay);
    },
    done(show: () => void) {
      running = false;
      if (!fresh) return run();
      show();
      settle(!source.state.doc.length);
    },
    fail() {
      running = false;
      if (!fresh) return run();
      fresh = false;
    },
    reset() {
      window.clearTimeout(timer);
      running = false;
      fresh = true;
      settle(true);
    },
  };
}

// ---- Mask ----

const text = input('text', 'Your text', 'Paste the text you want to share…', () => {
  status();
  masking.change();
});
const masked = output('masked', 'Masked text', 'The masked version appears here.');
openIn(button('copy'), ['tokens', 'diff', 'text', 'markdown'], () => button('copy').disabled ? {} : { text: masked.text });
const openMenu = button('copy').nextElementSibling!.querySelector('button')!;

openMenu.setAttribute('aria-describedby', 'pending reminder');

const masking = lane(text.view, 'masked', () => [button('copy'), openMenu], text => ({
  type: 'mask', text, phrases, off: switches.filter(({ checked }) => !checked).map(({ dataset }) => dataset.kind!),
}));

function showMasked(result: Extract<Reply, { type: 'mask' }>['result']) {
  masked.show(result);
  hold(result.held);
  for (const { dataset, checked, parentElement } of switches) {
    const count = result.counts[dataset.kind!].toLocaleString();
    parentElement!.querySelector('strong')!.textContent = checked ? count : count === '0' ? 'Off' : count + ' not masked';
  }
  const { NAME: names, LABEL: labels } = result.counts;
  const total = result.spans.length / 2;
  byId('summary').textContent = !result.text ? 'Nothing masked yet.' : plural(total, 'item') + ' masked' +
    (names ? ', ' + names.toLocaleString() + ' from your words' : '') + '.' +
    (labels ? ' ' + (labels === 1 ? 'One part' : labels.toLocaleString() + ' parts') + ' of your text looked like a label already, so that is masked too.' : '');
  showPhrases(result.absent);
  const ideas = result.names.map(name => chip('+ ' + name, 'Mask ' + name, () => add(name)));
  byId('pending').textContent = !ideas.length ? '' : ideas.length === 1
    ? 'One suggested name is still visible.' : plural(ideas.length, 'suggested name') + ' are still visible.';
  const question = document.createElement('span');
  question.className = 'notice';
  question.textContent = 'Select to mask';
  byId('ideas').hidden = !ideas.length;
  fill('ideas', ideas.length ? [question, ...ideas] : []);
}

function chip(text: string, label: string, act: () => void) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  element.ariaLabel = label;
  element.addEventListener('click', act);
  return element;
}

// Rebuilding a list must not drop the keyboard focus inside it.
function fill(id: string, children: HTMLElement[]) {
  const active = document.activeElement;
  const inside = byId(id).contains(active);
  byId(id).replaceChildren(...children);
  if (!inside) return;
  const buttons = [...byId(id).querySelectorAll('button')];
  const next = buttons.find(each => each.textContent === active!.textContent) ?? buttons[0];
  // Copy becomes enabled once this worker message is fully applied.
  if (!next && id === 'ideas') queueMicrotask(() => button('copy').focus());
  else (next ?? byId('phrase')).focus();
}

function showPhrases(absent: string[] = []) {
  fill('phrases', phrases.map(phrase => chip(
    phrase + (absent.includes(phrase) ? ' (not in this text)' : '') + ' ×',
    'Stop masking ' + phrase,
    () => setPhrases(phrases.filter(other => other !== phrase)),
  )));
}

function setPhrases(next: string[]) {
  phrases = next;
  status();
  showPhrases();
  masking.change(0);
}

function add(value: string) {
  const phrase = value.trim().replace(/\s+/g, ' ');
  if (!phrase) return false;
  if (phrases.some(other => fold(other) === fold(phrase))) status('“' + phrase + '” is already in the list.');
  else setPhrases([...phrases, phrase]);
  return true;
}

byId('add').addEventListener('submit', event => {
  event.preventDefault();
  const field = byId<HTMLInputElement>('phrase');
  if (add(field.value)) field.value = '';
  field.focus();
});
for (const each of switches) each.addEventListener('change', () => masking.change(0));

// ---- Restore ----

const reply = input('reply', 'Reply with labels', 'Paste the reply that uses the labels…', () => {
  status();
  restoring.change();
});
const restored = output('restored', 'Restored reply', 'The reply with the original values appears here.');
const restoring = lane(reply.view, 'restored', () => [button('copy-restored')], text => ({ type: 'restore', text }));

function showRestored({ count, unknown, bare, unused, ...result }: Extract<Reply, { type: 'restore' }>['result']) {
  restored.show(result);
  byId('restore-summary').textContent = !result.text ? 'Paste the reply to swap its labels back.' :
    !held ? 'Mask your text in this tab first. Labels from another tab or an earlier session can’t be restored.' :
    plural(count, 'label') + ' swapped back.';
  const notes = !result.text ? [] : [
    unknown.length && 'Not from this session, so left as is: ' + list(unknown) + '.',
    bare.length && 'Maybe labels, but without their brackets, so left as is: ' + list(bare) + '.',
    count && unused.length && 'In your masked text but not in this reply: ' + list(unused) + '.',
  ].filter(note => typeof note === 'string');
  byId('restore-notes').hidden = !notes.length;
  byId('restore-notes').replaceChildren(...notes.map(note => {
    const item = document.createElement('li');
    item.textContent = note;
    return item;
  }));
}

// ---- Session ----

const warn = (event: BeforeUnloadEvent) => event.preventDefault();
function hold(count: number) {
  held = count;
  if (held) window.addEventListener('beforeunload', warn);
  else window.removeEventListener('beforeunload', warn);
}

function setMode(restore: boolean) {
  button('show-mask').ariaPressed = String(!restore);
  button('show-restore').ariaPressed = String(restore);
  byId('masking').hidden = restore;
  byId('restoring').hidden = !restore;
  status();
  restoreAgain();
}
// The text may have new labels since the reply was last restored.
function restoreAgain() {
  if (!byId('restoring').hidden && reply.view.state.doc.length) restoring.change(0);
}
button('show-mask').addEventListener('click', () => setMode(false));
button('show-restore').addEventListener('click', () => setMode(true));

button('clear').addEventListener('click', () => {
  worker?.terminate();
  worker = undefined;
  text.load('');
  reply.load('');
  phrases = [];
  byId<HTMLInputElement>('phrase').value = '';
  for (const each of switches) each.checked = true;
  const empty = { text: '', spans: new Uint32Array() };
  showMasked({ ...empty, counts: Object.fromEntries(switches.map(({ dataset }) => [dataset.kind!, 0])), absent: [], names: [], held: 0 });
  showRestored({ ...empty, count: 0, unknown: [], bare: [], unused: [] });
  masking.reset();
  restoring.reset();
  setMode(false);
  status('Session cleared. The originals are gone.');
  text.view.focus();
});

for (const [id, pane] of [['copy', masked], ['copy-restored', restored]] as const) {
  button(id).addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(pane.text);
      status('Copied.');
    } catch {
      status('Could not copy. Select the text and use your device’s Copy command.', true);
    }
  });
}

masking.reset();
receive(({ text: received = '' }) => {
  text.load(received);
  masking.change(0);
});
