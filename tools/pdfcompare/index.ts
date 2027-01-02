import './style.css';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Change, Comparison, Kind, Tokens } from './changes.ts';
import { pane, type Draw, type Mark } from './pane.ts';
import { boxes, CompareError, phrase, readWords, type Reading, type Word } from './words.ts';
import type { Reply, Request } from './worker.ts';

export { CompareError };
export type { Change, Draw, Kind };
export type Side = { doc: PDFDocumentProxy; name: string };
export type Options = {
  // Starts worker.ts. The host decides how, because that depends on its bundler and security policy.
  worker: () => Worker;
  draw: Draw;
};
type Result = Comparison & { readings: [Reading, Reading]; sides: [Side, Side] };

const names: Record<Kind, string> = { changed: 'Changed', added: 'Added', removed: 'Removed', moved: 'Moved', renumbered: 'Renumbered' };
const kinds = Object.keys(names) as Kind[];
const maxRows = 5000;

const markup = `
<div class="pc-progress" hidden>
  <span role="status"></span>
  <progress max="1" aria-label="Comparison progress"></progress>
</div>
<div class="pc-result" hidden>
  <p class="pc-headline" role="status"></p>
  <div class="pc-columns">
    <section class="pc-changes" aria-label="Changes">
      <div class="pc-row pc-kinds" role="group" aria-label="Show"></div>
      <p class="pc-more" hidden></p>
      <ol></ol>
    </section>
    <div class="pc-main">
      <div class="pc-row pc-bar">
        <button type="button" data-step="-1">← Previous</button>
        <button type="button" data-step="1" class="pc-next">Next →</button>
        <span class="pc-position" role="status"></span>
        <label><input type="checkbox" checked> Scroll together</label>
        <span class="pc-row pc-zoom" role="group" aria-label="Zoom">
          <button type="button" data-zoom="" aria-pressed="true">Fit</button>
          <button type="button" data-zoom="1" aria-pressed="false">100%</button>
          <button type="button" data-zoom="1.5" aria-pressed="false">150%</button>
        </span>
      </div>
      <div class="pc-current-text"></div>
      <div class="pc-row pc-sides" role="group" aria-label="Version">
        <button type="button" data-side="0" aria-pressed="false">Original</button>
        <button type="button" data-side="1" aria-pressed="true">Revised</button>
      </div>
      <div class="pc-views">
        <section aria-label="Original"><p><strong>Original</strong> <span></span></p><div class="pc-pages" role="region" aria-label="Original pages" tabindex="0"></div></section>
        <section aria-label="Revised" class="pc-front"><p><strong>Revised</strong> <span></span></p><div class="pc-pages" role="region" aria-label="Revised pages" tabindex="0"></div></section>
      </div>
    </div>
  </div>
  <p class="pc-notes"></p>
</div>`;

const count = (n: number, word: string) => n.toLocaleString('en') + ' ' + word + (n === 1 ? '' : 's');
const tokens = (words: Word[]): Tokens => ({
  text: words.map(word => word.text), start: words.map(word => word.start),
  clause: words.map(word => word.clause), broken: words.map(word => word.broken),
});
const shorten = (text: string) => text.length > 280 ? text.slice(0, 180).replace(/\s\S*$/, '') + ' … ' + text.slice(-80).replace(/^\S*\s/, '') : text;

// Shows what changed in the text of two PDFs: a list of changes beside both
// documents. Styles and behavior stay inside `root`.
export function pdfCompare(root: HTMLElement, { worker: start, draw }: Options) {
  root.classList.add('pdf-compare');
  root.innerHTML = markup;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const list = find<HTMLOListElement>('ol');
  const views = [...root.querySelectorAll<HTMLElement>('.pc-pages')] as [HTMLElement, HTMLElement];
  const together = find<HTMLInputElement>('.pc-bar input');
  const progress = find<HTMLProgressElement>('progress');
  const readings = new WeakMap<PDFDocumentProxy, Reading>();

  let result: Result | undefined;
  let hidden = new Set<Kind>(['renumbered']);
  let shown: number[] = []; // positions in result.changes that the list shows
  let current = -1;
  let rows = new Map<number, HTMLButtonElement>();
  let worker: Worker | undefined;
  let task: AbortController | undefined;
  let levels: [number, number][] = [];
  let zoomed = false; // the visitor chose a zoom
  let lead: 0 | 1 | undefined; // the view that the visitor is scrolling

  const panes = [0, 1].map(side => pane(views[side]!, draw, id => select(id), () => follow(side as 0 | 1))) as [ReturnType<typeof pane>, ReturnType<typeof pane>];

  const words = (change: Change, side: 0 | 1) => result!.readings[side].words.slice(...(side ? change.b : change.a));

  function pagesOf(change: Change) {
    const [a, b] = [words(change, 0)[0]?.page, words(change, 1)[0]?.page];
    if (a === undefined || b === undefined || a === b) return 'Page ' + ((b ?? a)! + 1);
    return `Page ${a + 1} → ${b + 1}`;
  }

  // The words around a short change, from the side that has it.
  function around(change: Change) {
    const side = change.kind === 'removed' ? 0 : 1;
    const all = result!.readings[side].words;
    const [from, to] = side ? change.b : change.a;
    if (change.kind === 'moved' || to - from > 12 || change.a[1] - change.a[0] > 12) return ['', ''];
    const before = all.slice(Math.max(0, from - 4), from);
    const cut = before.findLastIndex(word => word.start);
    const after = all.slice(to, to + 4);
    const end = after.findIndex(word => word.start);
    return [phrase(before.slice(Math.max(0, cut))), phrase(end < 0 ? after : after.slice(0, end))];
  }

  function describe(change: Change) {
    const [before, after] = around(change);
    const nodes: (string | Node)[] = [];
    const add = (tag: 'del' | 'ins' | 'span', text: string) => {
      if (!text) return;
      const node = document.createElement(tag);
      node.textContent = text;
      if (nodes.length) nodes.push(' ');
      nodes.push(node);
    };
    add('span', before!);
    if (change.kind !== 'moved') add('del', shorten(phrase(words(change, 0))));
    add(change.kind === 'moved' ? 'span' : 'ins', shorten(phrase(words(change, 1))));
    add('span', after!);
    return nodes;
  }

  function heading(change: Change) {
    const node = document.createElement('small');
    const name = document.createElement('strong');
    name.textContent = names[change.kind];
    name.className = 'pc-' + change.kind;
    node.append(name, ' ', pagesOf(change));
    return node;
  }

  function showList() {
    const { changes } = result!;
    const all = changes.flatMap((change, i) => hidden.has(change.kind) ? [] : [i]);
    shown = all.slice(0, maxRows);
    rows = new Map();
    list.replaceChildren(...shown.map(i => {
      const change = changes[i]!;
      const item = document.createElement('li');
      const button = document.createElement('button');
      const text = document.createElement('span');
      button.type = 'button';
      button.dataset.id = String(i);
      text.append(...describe(change));
      button.append(heading(change), text);
      item.append(button);
      rows.set(i, button);
      return item;
    }));
    const more = find('.pc-more');
    more.hidden = all.length <= maxRows;
    more.textContent = `Only the first ${count(maxRows, 'change')} of ${all.length.toLocaleString('en')} are listed. All of them are highlighted on the pages.`;
    for (const one of panes) one.hide(hidden);
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-step]')) button.disabled = !shown.length;
    showCurrent();
  }

  function showCurrent() {
    const at = shown.indexOf(current);
    for (const [id, button] of rows) {
      if (id === current) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    find('.pc-position').textContent = at >= 0 ? `${(at + 1).toLocaleString('en')} of ${shown.length.toLocaleString('en')}` : shown.length ? '' : 'None shown';
    const change = result!.changes[current];
    find('.pc-current-text').replaceChildren(...change ? [heading(change), ...describe(change)] : []);
  }

  function select(id: number) {
    const change = result?.changes[id];
    if (!change) return;
    current = id;
    // Where only one version fits on the screen, show the one with the change.
    if (change.kind === 'removed') front(0);
    else if (change.kind === 'added') front(1);
    reveal();
    showCurrent();
    const row = rows.get(id);
    if (row && list.clientHeight) {
      const [outer, inner] = [list.getBoundingClientRect(), row.getBoundingClientRect()];
      if (inner.top < outer.top || inner.bottom > outer.bottom) list.scrollTop += inner.top - outer.top - outer.height / 3;
    }
  }

  // Scroll both versions to the current change.
  function reveal() {
    const change = result?.changes[current];
    if (!change) return;
    lead = undefined;
    for (const side of [0, 1] as const) {
      const { words: all, pages } = result!.readings[side];
      const [from, to] = side ? change.b : change.a;
      // Without words on this side, point between its neighbors.
      const word = all[from] ?? all.at(-1)!;
      const box = boxes([word])[0]!;
      const { width, height } = pages[box.page]!;
      const top = to > from || all[from] ? box.top : box.bottom;
      panes[side].reveal(current, box.page, top / height, (box.left + box.right) / 2 / width);
    }
  }

  function step(by: number) {
    if (!shown.length) return;
    const at = shown.indexOf(current);
    select(shown[at < 0 ? 0 : (at + by + shown.length) % shown.length]!);
  }

  function front(side: 0 | 1) {
    for (const [i, view] of views.entries()) view.parentElement!.classList.toggle('pc-front', i === side);
    for (const button of root.querySelectorAll<HTMLElement>('[data-side]')) button.setAttribute('aria-pressed', String(Number(button.dataset.side) === side));
  }

  // An empty zoom fits the page to its view.
  function resize(zoom: string) {
    for (const button of root.querySelectorAll<HTMLElement>('[data-zoom]')) button.setAttribute('aria-pressed', String(button.dataset.zoom === zoom));
    find('.pc-views').style.setProperty('--zoom', zoom || '1');
    find('.pc-views').classList.toggle('pc-zoomed', zoom !== '');
  }

  // Keep the same text level in both views, between places that match.
  function follow(side: 0 | 1) {
    if (lead !== side || !together.checked || !levels.length) return;
    const other = side ? 0 : 1;
    const at = panes[side].position();
    let [low, high] = [0, levels.length - 1];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (levels[middle]![side] <= at) low = middle;
      else high = middle;
    }
    const [from, to] = [levels[low]!, levels[high]!];
    const share = to[side] > from[side] ? (at - from[side]) / (to[side] - from[side]) : 0;
    panes[other].scrollTo(from[other] + share * (to[other] - from[other]));
  }

  function align({ links, readings: [a, b] }: Comparison & { readings: [Reading, Reading] }) {
    levels = [[0, 0]];
    const place = ({ words, pages }: Reading, at: number) => {
      const { run } = words[at]!.parts[0]!;
      return run.page + Math.min(1, Math.max(0, run.y / pages[run.page]!.height));
    };
    for (const [x, y] of links) {
      const next: [number, number] = [place(a, x), place(b, y)];
      const last = levels.at(-1)!;
      if (next[0] > last[0] && next[1] > last[1]) levels.push(next);
    }
    levels.push([a.pages.length, b.pages.length]);
  }

  const controls = new AbortController();
  const on = (node: HTMLElement, type: string, run: (event: Event) => void) => node.addEventListener(type, run, { signal: controls.signal, passive: true });
  for (const [side, view] of views.entries()) for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) on(view, type, () => { lead = side as 0 | 1; });
  on(root, 'click', event => {
    const button = (event.target as Element).closest('button');
    if (!button || !result) return;
    const { id, step: by, side, zoom, kind } = button.dataset;
    if (id) {
      select(Number(id));
      // On a small screen the pages are above the list.
      const main = find('.pc-main');
      if (main.getBoundingClientRect().bottom < 200) main.scrollIntoView({ block: 'start' });
    } else if (by) step(Number(by));
    else if (side) {
      front(Number(side) as 0 | 1);
      reveal();
    } else if (zoom !== undefined) {
      zoomed = true;
      resize(zoom);
      reveal();
    } else if (kind) {
      hidden = new Set(hidden);
      if (!hidden.delete(kind as Kind)) hidden.add(kind as Kind);
      button.setAttribute('aria-pressed', String(!hidden.has(kind as Kind)));
      showList();
    }
  });

  function show(next: Result) {
    result = next;
    const { changes, sides, common } = next;
    const numbers = changes.filter(change => change.kind === 'renumbered').length;
    const rest = changes.length - numbers;
    find('.pc-headline').textContent = !changes.length ? 'No text changes found.'
      : (rest ? count(rest, 'change') : 'No other changes') + (numbers ? `, and ${count(numbers, 'renumbered heading')} or clause${numbers === 1 ? '' : 's'}` : '')
      + (common < .1 ? '. These files have little text in common.' : '');
    hidden = new Set(rest ? ['renumbered'] : []);
    find('.pc-kinds').replaceChildren(...kinds.flatMap(kind => {
      const n = changes.filter(change => change.kind === kind).length;
      if (!n) return [];
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.kind = kind;
      button.className = 'pc-' + kind;
      button.textContent = names[kind] + ' ' + n.toLocaleString('en');
      button.setAttribute('aria-pressed', String(!hidden.has(kind)));
      return [button];
    }));
    find('.pc-changes').hidden = find('.pc-bar [data-step]').hidden = find('.pc-next').hidden = find('.pc-position').hidden = !changes.length;
    const notes = ['This compares text. Changes to pictures, signatures, form entries, comments and formatting aren’t listed. Repeated headers and footers are compared once, without page numbers.'];
    for (const side of [0, 1] as const) {
      const { blank, pages } = next.readings[side];
      const name = views[side].parentElement!.querySelector('span')!;
      name.textContent = `${sides[side].name} · ${count(pages.length, 'page')}`;
      if (blank.length) {
        const few = blank.slice(0, 10).map(index => index + 1).join(', ') + (blank.length > 10 ? '…' : '');
        notes.push(`${sides[side].name} has no text on page${blank.length > 1 ? 's' : ''} ${few}, so changes there aren’t listed.`);
      }
    }
    find('.pc-notes').textContent = notes.join(' ');
    find('.pc-progress').hidden = true;
    find('.pc-result').hidden = false;
    // A page that fits a phone is too small to read.
    if (!zoomed) resize(root.clientWidth < 560 ? '1' : '');
    for (const side of [0, 1] as const) {
      const marks = changes.map((change, id): Mark => ({ id, kind: change.kind, words: words(change, side) })).filter(mark => mark.words.length);
      panes[side].show(sides[side].doc, next.readings[side], marks);
    }
    align(next);
    front(1);
    current = -1;
    showList();
    if (shown.length) select(shown[0]!);
  }

  function run(request: Request, signal: AbortSignal) {
    return new Promise<Comparison>((resolve, reject) => {
      const own = worker = start();
      const end = () => {
        own.terminate();
        if (worker === own) worker = undefined;
      };
      signal.addEventListener('abort', () => {
        end();
        reject(signal.reason);
      });
      own.onmessage = ({ data }: MessageEvent<Reply>) => {
        end();
        if (data) resolve(data);
        else reject(new Error('Comparison failed'));
      };
      own.onerror = event => {
        event.preventDefault();
        end();
        reject(new Error('The worker stopped'));
      };
      own.postMessage(request);
    });
  }

  function clear() {
    task?.abort();
    task = undefined;
    result = undefined;
    shown = [];
    levels = [];
    current = -1;
    rows = new Map();
    for (const one of panes) one.clear();
    find('.pc-result').hidden = find('.pc-progress').hidden = true;
    for (const name of ['ol', '.pc-kinds', '.pc-headline', '.pc-notes', '.pc-position', '.pc-current-text']) find(name).replaceChildren();
    for (const name of root.querySelectorAll('.pc-views p span')) name.textContent = '';
  }

  return {
    // Resolves to the changes, or to null when something else replaced this
    // comparison. A CompareError has a message for the visitor.
    async compare(original: Side, revised: Side): Promise<Change[] | null> {
      clear();
      const own = task = new AbortController();
      const sides: [Side, Side] = [original, revised];
      const status = find('.pc-progress span');
      find('.pc-progress').hidden = false;
      const total = original.doc.numPages + revised.doc.numPages;
      let done = 0;
      try {
        const read: Reading[] = [];
        for (const { doc, name } of sides) {
          const before = done;
          status.textContent = 'Reading ' + name + '…';
          let reading = readings.get(doc);
          if (!reading) readings.set(doc, reading = await readWords(doc, own.signal, page => { progress.value = (before + page) / total * .9; }));
          done += doc.numPages;
          if (!reading.words.length) throw new CompareError(name + ' has no text to compare. It may be a scan.');
          read.push(reading);
        }
        const both = read as [Reading, Reading];
        status.textContent = 'Comparing…';
        progress.value = .95;
        const comparison = await run({ a: tokens(both[0].words), b: tokens(both[1].words) }, own.signal);
        if (own.signal.aborted) return null;
        show({ ...comparison, readings: both, sides });
        return comparison.changes;
      } catch (error) {
        if (own.signal.aborted) return null;
        clear();
        throw error;
      }
    },
    // The listed changes as plain text.
    text() {
      if (!result) return '';
      return shown.map((i, n) => {
        const change = result!.changes[i]!;
        const quote = (side: 0 | 1) => '“' + phrase(words(change, side)) + '”';
        const [before, after] = around(change);
        const what = change.kind === 'moved' || change.kind === 'added' ? quote(1) : change.kind === 'removed' ? quote(0)
          : (change.a[0] < change.a[1] ? quote(0) : 'no number') + ' → ' + (change.b[0] < change.b[1] ? quote(1) : 'no number');
        return `${n + 1}. ${names[change.kind]}, ${pagesOf(change).toLowerCase()}: ${what}` + (before || after ? ` in “${[before, '…', after].filter(Boolean).join(' ')}”` : '');
      }).join('\n');
    },
    clear,
    destroy() {
      clear();
      controls.abort();
      root.classList.remove('pdf-compare');
      root.replaceChildren();
    },
  };
}
