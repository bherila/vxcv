import { tools } from '../../scripts/tools.mjs';
import { status } from './ui.ts';

export type Payload = { text?: string; files?: File[] };

const nameOf = (slug: string) => tools.find(tool => tool.slug === slug)?.name ?? 'the other tool';
const isEmpty = ({ text, files }: Payload) => !text && !files?.length;

// Resolves when the new tab asks for its data. Rejects when it closes first.
function ready(tab: Window, stop: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    window.addEventListener('message', event => {
      if (event.source === tab && event.origin === location.origin && event.data?.type === 'vxcv-ready') resolve();
    }, { signal: stop });
    const watch = window.setInterval(() => {
      if (tab.closed) reject(new Error('The other tab closed before it was ready. Try again.'));
    }, 500);
    stop.addEventListener('abort', () => window.clearInterval(watch));
  });
}

async function send(slug: string, read: () => Payload | Promise<Payload>) {
  const pending = read();
  if (!(pending instanceof Promise) && isEmpty(pending)) return status('There is nothing to open yet.', true);
  // Browsers only allow a new tab during the click, so slow results follow it.
  const tab = window.open('/' + slug + '#receive');
  if (!tab) {
    if (pending instanceof Promise) pending.catch(() => {});
    return status('Allow pop-ups for this page and try again.', true);
  }
  status('Opening in ' + nameOf(slug) + '…');
  const done = new AbortController();
  try {
    const [payload] = await Promise.all([pending, ready(tab, done.signal)]);
    if (isEmpty(payload)) throw new Error('There is nothing to open yet.');
    tab.postMessage({ type: 'vxcv-transfer', from: document.querySelector('main')!.dataset.tool, payload }, location.origin);
    status('Opened in ' + nameOf(slug) + '.');
  } catch (error) {
    tab.close();
    status(error instanceof Error ? error.message : 'Could not open this in another tool.', true);
  } finally {
    done.abort();
  }
}

let menuId = 0;

// Adds an "Open in…" menu after a button. `read` returns the current result.
// Tools that are not in the directory are left out.
export function openIn(after: HTMLElement, slugs: string[], read: () => Payload | Promise<Payload>) {
  const root = document.createElement('span');
  const toggle = document.createElement('button');
  const menu = document.createElement('span');
  root.className = 'open-in';
  toggle.type = 'button';
  toggle.textContent = 'Open in…';
  menu.hidden = true;
  menu.id = 'destinations-' + ++menuId;
  menu.setAttribute('role', 'group');
  menu.ariaLabel = 'Open in a new tab';
  toggle.setAttribute('aria-controls', menu.id);

  function outside(event: Event) {
    if (!event.composedPath().includes(root)) show(false);
  }

  function show(open: boolean) {
    toggle.ariaExpanded = String(open);
    menu.hidden = !open;
    // Items only exist while the menu is open, so arrow keys skip them otherwise.
    menu.replaceChildren(...open ? items() : []);
    menu.style.translate = '';
    if (!open) {
      document.removeEventListener('click', outside);
      document.removeEventListener('focusin', outside);
      return;
    }
    document.addEventListener('click', outside);
    document.addEventListener('focusin', outside);
    const { left, right } = menu.getBoundingClientRect();
    const edge = document.documentElement.clientWidth - 12;
    if (right > edge) menu.style.translate = Math.max(edge - right, 12 - left) + 'px';
    menu.scrollIntoView({ block: 'nearest' });
  }
  function items() {
    const note = document.createElement('small');
    note.textContent = 'Opens in a new tab. Nothing is saved.';
    return [...slugs.flatMap(slug => tools.filter(tool => tool.slug === slug && tool.takes)).map(({ slug, name, takes }) => {
      const item = document.createElement('button');
      const label = document.createElement('strong');
      item.type = 'button';
      label.textContent = name;
      item.append(label, ' ' + takes);
      item.addEventListener('click', () => {
        show(false);
        toggle.focus();
        void send(slug, read);
      });
      return item;
    }), note];
  }

  toggle.addEventListener('click', () => show(Boolean(menu.hidden)));
  root.addEventListener('keydown', event => {
    if (menu.hidden || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      show(false);
      toggle.focus();
      return;
    }
    const buttons = [...menu.querySelectorAll('button')];
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    const last = buttons.length - 1;
    const next = {
      Home: 0, End: last,
      ArrowDown: index === last ? 0 : index + 1,
      ArrowUp: index <= 0 ? last : index - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[next]?.focus();
  });
  show(false);
  root.append(toggle, menu);
  after.after(root);
}

// Accepts one hand-off from the tab that opened this page. Both tabs check the
// other window and the origin, and the data never touches a URL or storage.
export function receive(load: (payload: Payload) => void) {
  if (location.hash !== '#receive') return;
  history.replaceState(null, '', location.pathname);
  const note = document.createElement('p');
  note.className = 'panel arrival';
  note.role = 'status';
  document.querySelector('main > header')!.after(note);
  const sender = window.opener as Window | null;
  const missing = () => { note.textContent = 'Nothing arrived. Go back to the first tab and choose “Open in…” again.'; };
  if (!sender) return missing();
  note.textContent = 'Waiting for the other tab…';

  const done = new AbortController();
  const watch = window.setInterval(() => {
    if (!sender.closed) return;
    done.abort();
    missing();
  }, 1000);
  done.signal.addEventListener('abort', () => window.clearInterval(watch));
  window.addEventListener('message', event => {
    if (event.source !== sender || event.origin !== location.origin || event.data?.type !== 'vxcv-transfer') return;
    done.abort();
    window.opener = null;
    const { from, payload } = event.data as { from: string; payload: Payload };
    const title = document.createElement('strong');
    title.textContent = 'Received from ' + nameOf(from) + '.';
    note.replaceChildren(title, ' It came straight from the other tab and was not saved.');
    load(payload);
  }, { signal: done.signal });
  sender.postMessage({ type: 'vxcv-ready' }, location.origin);
}
