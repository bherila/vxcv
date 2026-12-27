import { byId } from './lib/ui.ts';

const origin = 'https://bherila.net';
const valid = /^[A-Za-z0-9]{1,64}$/;

export function sharing(kind: 'markdown' | 'toon', content: () => string, load: (text: string) => void) {
  const title = byId<HTMLInputElement>('title');
  const save = byId<HTMLButtonElement>('save');
  const update = byId<HTMLButtonElement>('update');
  const copy = byId('copy-link');
  const message = byId('sharing');
  const parts = location.pathname.split('/');
  let code: string | null = null;

  function showLink(value: string) {
    code = value;
    update.hidden = copy.hidden = false;
    save.textContent = 'Save as new copy';
  }
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.origin + '/' + kind + '/s/' + code);
      message.textContent = 'Copied the link to the saved version.';
    } catch {
      message.textContent = 'Copy the link from the address bar.';
    }
  };

  function publish(target: string | null) {
    const draft = {type: 'vxcv-draft', kind, code: target, title: title.value, content: content()};
    if (!draft.content.trim()) {
      message.textContent = 'Enter valid content before saving.';
      return;
    }
    const popup = window.open(origin + '/tools/publish/' + kind + (target ? '/' + target : ''),
      '_blank', 'popup,width=620,height=740');
    if (!popup) {
      message.textContent = 'Allow pop-ups for this page and try again.';
      return;
    }
    message.textContent = 'Review the draft in the new window. Only the owner can update a link.';
    save.disabled = update.disabled = true;
    let sent = false;
    function finish(text: string) {
      message.textContent = text;
      window.removeEventListener('message', receive);
      clearInterval(watch);
      save.disabled = update.disabled = false;
    }
    function receive(event: MessageEvent) {
      const data = event.data;
      if (event.origin !== origin || event.source !== popup || data?.kind !== kind) return;
      if (!sent && data.type === 'vxcv-ready' && data.code === target) {
        sent = true;
        popup?.postMessage(draft, origin);
      } else if (sent && data.type === 'vxcv-saved' && typeof data.code === 'string' &&
                 valid.test(data.code) && (!target || target === data.code)) {
        history.replaceState(null, '', '/' + kind + '/s/' + data.code);
        showLink(data.code);
        finish('Saved the reviewed version.');
      }
    }
    window.addEventListener('message', receive);
    const start = Date.now();
    const watch = setInterval(() => {
      if (popup.closed || Date.now() - start > 600000) finish('No confirmation received. Check the sharing window or try again.');
    }, 750);
  }
  save.onclick = () => publish(null);
  update.onclick = () => publish(code);

  if (parts[2] !== 's' || !valid.test(parts[3] ?? '')) return;
  const requested = parts[3];
  const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('main textarea, main input');
  fields.forEach(field => field.disabled = true);
  save.disabled = true;
  message.textContent = 'Loading saved document…';
  fetch(origin + '/tools/shared/' + kind + '/' + requested, {
    credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error',
    signal: AbortSignal.timeout(20000),
  }).then(async response => {
    if (!response.ok) throw new Error();
    const document = await response.json();
    if (typeof document.content !== 'string') throw new Error();
    title.value = document.title ?? '';
    load(document.content);
    showLink(requested);
    message.textContent = 'Loaded saved version.';
  }).catch(() => {
    message.textContent = 'Could not open the saved document. Check the link or reload to try again.';
  }).finally(() => {
    fields.forEach(field => field.disabled = false);
    save.disabled = false;
  });
}
