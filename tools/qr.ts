import './qr.css';
import { describe, reveal, type Contents } from './lib/qr-contents.ts';
import { contactText, excess, make, path, scaleFor, svg, wifiText, type Matrix } from './lib/qr-make.ts';
import { openIn, receive } from './lib/transfer.ts';
import { byId, copyButton, status } from './lib/ui.ts';

const main = document.querySelector('main')!;
const input = (id: string) => byId<HTMLInputElement>(id);
const code = byId('code') as Element as SVGSVGElement;
const results = byId('results');
const fields = byId('make').querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');

let mode = 'link';
let matrix: Matrix | undefined;
let worker: Worker | undefined;

// ---- Make ----

// The text to encode, or what is still missing.
function contents(): { text: string } | { missing: string } {
  if (mode === 'wifi') {
    const [name, password, security] = ['network', 'password', 'security'].map(id => input(id).value);
    if (!name) return { missing: 'Enter the network name to make a code.' };
    if (!password && security !== 'nopass') return { missing: 'Enter the password, or choose “No password”.' };
    return { text: wifiText({ name, password, security, hidden: input('hidden').checked }) };
  }
  if (mode === 'contact') {
    const [given, family, phone, email] = ['given', 'family', 'phone', 'email'].map(id => input(id).value);
    if (![given, family, phone, email].some(value => value.trim())) return { missing: 'Enter a name, phone number or email address to make a code.' };
    return { text: contactText({ given, family, phone, email }) };
  }
  const { value } = input('text');
  // Blanks around a pasted link would become part of the code.
  const text = /^\s*https?:\S+\s*$/i.test(value) ? value.trim() : value;
  return text.trim() ? { text } : { missing: 'Enter a link or text to make a code.' };
}

function advice(text: string) {
  if (matrix!.length > 100) return 'This code is dense. Print it large, or shorten the text so phones can read it.';
  if (mode === 'link' && /^(?:[a-z\d-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i.test(text.trim())) return 'If this is a link, start it with https:// so phones open it.';
  return '';
}

function draw() {
  status();
  matrix = undefined;
  const found = contents();
  let message = 'missing' in found ? found.missing : '';
  if ('text' in found) {
    const over = excess(found.text);
    const plain = !/[^\0-\x7f]/.test(found.text);
    if (over) {
      message = 'This is ' + over.toLocaleString() + (plain ? over === 1 ? ' character' : ' characters' : over === 1 ? ' byte' : ' bytes') +
        ' too long for one code. Shorten it to make a code.' +
        (plain ? '' : ' Accented letters, emoji and many scripts take 2 to 4 bytes each.');
    } else matrix = make(found.text);
  }
  byId('message').textContent = message;
  byId('message').classList.toggle('error', 'text' in found && !matrix);
  byId('advice').textContent = matrix && 'text' in found ? advice(found.text) : '';
  code.toggleAttribute('hidden', !matrix);
  code.setAttribute('viewBox', matrix ? `0 0 ${matrix.length} ${matrix.length}` : '0 0 0 0');
  code.setAttribute('aria-label', { link: 'QR code for your text', wifi: 'QR code for your Wi-Fi network', contact: 'QR code for your contact' }[mode] ?? '');
  byId('dots').setAttribute('d', matrix ? path(matrix) : '');
  for (const id of ['png', 'svg', 'copy']) byId<HTMLButtonElement>(id).disabled = !matrix;
}

function png(modules: Matrix) {
  const canvas = document.createElement('canvas');
  const scale = scaleFor(modules);
  canvas.width = canvas.height = modules.length * scale;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) context.fillRect(x * scale, y * scale, scale, scale);
  }));
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('No image')), 'image/png'));
}

function download(blob: Blob, name: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  status('Download started: ' + name + '.');
}

byId('png').addEventListener('click', async () => {
  try {
    download(await png(matrix!), 'qr-code.png');
  } catch {
    status('Could not make the PNG. Download the SVG instead.', true);
  }
});
byId('svg').addEventListener('click', () => download(new Blob([svg(matrix!)], { type: 'image/svg+xml' }), 'qr-code.svg'));
byId('copy').addEventListener('click', async () => {
  try {
    // Safari only allows the copy when the promise is handed over during the click.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png(matrix!) })]);
    status('Image copied.');
  } catch {
    status('This browser did not copy the image. Download the PNG instead.', true);
  }
});

// ---- Read ----

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function shown(text: string) {
  return reveal(text).map(part => part.hidden ? element('span', part.text, 'code-point') : part.text);
}

function card({ title, text, rows, notes, copy = ['Copy text', text], host, open }: Contents, index: number, source: string) {
  const section = element('section', '', 'panel stack');
  const heading = element('h2', title);
  const pane = element('code', '', 'contents');
  const buttons = element('div', '', 'actions');
  heading.id = 'result-' + index;
  section.setAttribute('aria-labelledby', heading.id);
  section.append(heading);
  if (source) section.append(element('p', source));
  if (host) {
    const site = element('strong');
    site.append(...shown(text.slice(...host)));
    pane.append(...shown(text.slice(0, host[0])), site, ...shown(text.slice(host[1])));
  } else pane.append(...shown(text));
  if (rows.length) {
    const list = element('dl');
    for (const [label, value] of rows) {
      const detail = element('dd');
      detail.append(...shown(value));
      list.append(element('dt', label), detail);
    }
    const exact = element('details');
    exact.append(element('summary', 'Exact contents'), pane);
    section.append(list, exact);
  } else section.append(pane);
  section.append(...notes.map(note => element('p', note, 'warning')));
  if (open) section.append(element('p', 'Nothing opens until you choose to. Check that the site in bold is the one you expect. Its ending matters most.'));
  const button = element('button', copy[0], notes.length ? '' : 'primary');
  button.type = 'button';
  button.id = 'copy-' + index;
  buttons.append(button);
  if (open) {
    const visit = element('button', 'Open website');
    visit.type = 'button';
    visit.addEventListener('click', () => window.open(open, '_blank', 'noopener,noreferrer'));
    buttons.append(visit);
  }
  section.append(buttons);
  results.append(section);
  copyButton(button.id, pane, () => copy[1]);
  openIn(button, ['text', 'mask', 'base64'], () => ({ text }));
}

function stop() {
  worker?.terminate();
  worker = undefined;
  results.replaceChildren();
}

function read(files: File[]) {
  if (!files.length) return;
  setMode('read');
  stop();
  status('Reading…');
  worker = new Worker(new URL('./lib/qr-worker.ts', import.meta.url), { type: 'module' });
  worker.addEventListener('error', () => {
    stop();
    status('Could not read this image here. Try a smaller image, or reload the page.', true);
  });
  worker.addEventListener('message', ({ data }: MessageEvent<(string[] | null)[]>) => {
    stop();
    const found = data.flatMap((texts, i) => (texts ?? []).map(text => ({ text, source: files.length > 1 ? files[i].name : '' })));
    const unopened = files.filter((_, i) => !data[i]).map(file => file.name);
    found.forEach(({ text, source }, i) => card(describe(text), i, source));
    const messages = found.length ? ['Found ' + (found.length === 1 ? 'one code' : found.length + ' codes') + '.'] : [];
    if (unopened.length) messages.push('This browser can’t open ' + unopened.join(', ') + ' as an image. Try a PNG, JPEG or screenshot.');
    if (!found.length && unopened.length < files.length) messages.push('No QR code found. Crop the image closer to the code, or use a sharper one.');
    status(messages.join(' '), !found.length || unopened.length > 0);
    results.firstElementChild?.scrollIntoView({ block: 'nearest' });
  });
  worker.postMessage(files);
}

byId('choose').addEventListener('click', () => input('file').click());
input('file').addEventListener('change', () => {
  read([...input('file').files!]);
  input('file').value = '';
});
document.addEventListener('paste', event => {
  const files = [...event.clipboardData?.files ?? []];
  // Copied text can come with a picture of itself. In a field, the text wins.
  const typing = event.target instanceof Element && event.target.closest('input, textarea');
  if (!files.length || typing && event.clipboardData!.getData('text/plain')) return;
  event.preventDefault();
  read(files);
});
const dragsFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', event => {
  if (!dragsFiles(event)) return;
  event.preventDefault();
  main.classList.add('dropping');
});
document.addEventListener('dragleave', event => {
  if (!event.relatedTarget) main.classList.remove('dropping');
});
document.addEventListener('drop', event => {
  if (!dragsFiles(event)) return;
  event.preventDefault();
  main.classList.remove('dropping');
  read([...event.dataTransfer!.files]);
});

// ---- Page ----

function setMode(next: string) {
  mode = next;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) button.ariaPressed = String(button.dataset.mode === mode);
  for (const group of document.querySelectorAll<HTMLElement>('[data-fields]')) group.hidden = group.dataset.fields !== mode;
  byId('make').hidden = mode === 'read';
  byId('read').hidden = mode !== 'read';
  draw();
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
  button.addEventListener('click', () => setMode(button.dataset.mode!));
}
for (const field of fields) field.addEventListener('input', () => {
  const open = input('security').value === 'nopass';
  byId('password-field').hidden = byId('wifi-note').hidden = open;
  draw();
});
byId('clear').addEventListener('click', () => {
  stop();
  for (const field of fields) {
    field.value = field.id === 'security' ? 'WPA' : '';
  }
  input('hidden').checked = false;
  byId('password-field').hidden = byId('wifi-note').hidden = false;
  draw();
  status('Session cleared.');
});
setMode(location.hash === '#wifi' ? 'wifi' : mode);
receive(({ text, files }) => {
  if (files?.length) return read(files);
  input('text').value = text ?? '';
  draw();
});
