import './scanner.css';
import { byId, status } from './lib/ui.ts';
import { openIn, receive } from './lib/transfer.ts';
import { convex, full, type Corners, type Mode, type Point } from './scanner/geometry.ts';
import type { Reply, Request } from './scanner/worker.ts';

const button = (id: string) => byId<HTMLButtonElement>(id);
const photo = byId<HTMLCanvasElement>('photo');
const preview = byId<HTMLCanvasElement>('proof');
const mode = byId<HTMLSelectElement>('mode');
const pages: Blob[] = [];
const files: File[] = [];
const urls = new Set<string>();
let worker: Worker | undefined;
let corners = full();
let detected: Corners | null = null;
let active = 0;
let turn = 0;
let version = 0;
let timer = 0;
let saving = false;
let making: { resolve: (file: File) => void; reject: (error: Error) => void } | undefined;

function show() {
  const editing = files.length > 0;
  byId('hint').hidden = editing || !!pages.length;
  button('clear').hidden = !editing && !pages.length;
  byId('saved').hidden = !pages.length;
  byId('count').textContent = pages.length + (pages.length === 1 ? ' page' : ' pages') + ' added';
  byId('current').textContent = 'Review page ' + (pages.length + 1) + (files.length > 1 ? ' · ' + (files.length - 1) + ' more waiting' : '');
  for (const id of ['camera', 'choose']) button(id).disabled = editing || !!making || pages.length >= 30;
  byId('export').hidden = editing;
  button('undo').disabled = editing || !!making;
  button('download').disabled = !!making;
}

function draw(bitmap: ImageBitmap, canvas: HTMLCanvasElement) {
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
}

function stop() {
  window.clearTimeout(timer);
  worker?.terminate();
  worker = undefined;
  saving = false;
  byId('editor').hidden = true;
  photo.width = preview.width = 0;
  version++;
}

function failed() {
  if (making) {
    making.reject(new Error('Could not create this PDF. Try fewer pages.'));
    making = undefined;
    show();
  } else if (files.length) {
    next('Could not process this image. Try a smaller JPEG or PNG.');
  }
}

function send(request: Request) {
  if (!worker) {
    const instance = worker = new Worker(new URL('./scanner/worker.ts', import.meta.url), { type: 'module' });
    instance.addEventListener('error', () => { if (instance === worker) failed(); });
    instance.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
      if (instance !== worker) return;
      if (data.type === 'error') return failed();
      if (data.type === 'pdf') {
        making?.resolve(data.file);
        making = undefined;
        if (!files.length) stop();
        show();
      } else if (data.type === 'photo') {
        draw(data.bitmap, photo);
        byId('editor').hidden = false;
        detected = data.detected;
        button('auto').disabled = !detected;
        turn = 0;
        active = 0;
        reset(detected);
        byId('current').focus();
      } else if (data.type === 'preview') {
        if (data.version !== version) return data.bitmap.close();
        draw(data.bitmap, preview);
        preview.ariaBusy = 'false';
        button('keep').disabled = false;
      } else {
        pages.push(data.file);
        const li = document.createElement('li');
        const thumb = document.createElement('canvas');
        const scale = Math.min(1, 160 / Math.max(preview.width, preview.height));
        thumb.width = Math.max(1, Math.round(preview.width * scale));
        thumb.height = Math.max(1, Math.round(preview.height * scale));
        thumb.getContext('2d')!.drawImage(preview, 0, 0, thumb.width, thumb.height);
        thumb.ariaHidden = 'true';
        li.append(thumb, 'Page ' + pages.length);
        byId('pages').append(li);
        next();
      }
    });
  }
  worker.postMessage(request);
}

function next(error = '') {
  stop();
  files.shift();
  show();
  if (files.length) {
    status(error || 'Opening next photo…', !!error);
    send({ type: 'photo', file: files[0] });
  } else {
    status(error, !!error);
    byId(pages.length ? 'count' : 'choose').focus();
  }
}

function add(input: File[]) {
  if (!input.length) return;
  if (files.length || making) return status('Finish the current pages before adding more images.', true);
  if (pages.length + input.length > 30 || input.some(file => file.size > 25_000_000)) {
    return status('Choose up to 30 photos in total, each up to 25 MB.', true);
  }
  files.push(...input);
  show();
  status('Opening photo…');
  send({ type: 'photo', file: files[0] });
}

function render(type: 'preview' | 'save') {
  send({ type, mode: mode.value as Mode, turn, corners, version });
}

function update() {
  for (const [i, handle] of handles.entries()) {
    const { x, y } = corners[i];
    handle.style.left = x * 100 + '%';
    handle.style.top = y * 100 + '%';
    handle.ariaPressed = String(active === i);
    handle.ariaDescription = Math.round(x * 100) + '% from left, ' + Math.round(y * 100) + '% from top';
    handle.disabled = saving;
  }
  byId('outline').setAttribute('points', corners.map(p => p.x * 100 + ',' + p.y * 100).join(' '));
  button('keep').disabled = true;
  mode.disabled = button('rotate').disabled = button('full').disabled = saving;
  button('auto').disabled = saving || !detected;
  if (saving) return;
  version++;
  preview.ariaBusy = 'true';
  window.clearTimeout(timer);
  timer = window.setTimeout(() => render('preview'), 70);
}

function reset(points: Corners | null) {
  corners = points ?? full();
  status(points ? 'Check the suggested edges.' : 'Using the full photo. Adjust the corners to crop.');
  update();
}

function move(point: Point) {
  if (saving) return;
  const proposed: Corners = [...corners];
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  proposed[active] = { x: clamp(point.x), y: clamp(point.y) };
  if (!convex(proposed)) return status('Keep all four corners separate and in order.', true);
  status();
  corners = proposed;
  update();
}

function position(event: MouseEvent) {
  const box = photo.getBoundingClientRect();
  return { x: (event.clientX - box.x) / box.width, y: (event.clientY - box.y) / box.height };
}

const handles = ['Top left', 'Top right', 'Bottom right', 'Bottom left'].map((label, i) => {
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.textContent = String(i + 1);
  handle.ariaLabel = 'Corner ' + (i + 1) + ', ' + label;
  handle.setAttribute('aria-describedby', 'help');
  function select() {
    active = i;
    for (const [index, other] of handles.entries()) other.ariaPressed = String(index === i);
  }
  handle.addEventListener('click', select);
  handle.addEventListener('pointerdown', event => {
    select();
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', event => {
    if (handle.hasPointerCapture(event.pointerId)) move(position(event));
  });
  handle.addEventListener('keydown', event => {
    const step = event.shiftKey ? 0.05 : 0.005;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!delta || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    select();
    move({ x: corners[i].x + delta[0], y: corners[i].y + delta[1] });
  });
  byId('corners').append(handle);
  return handle;
});

photo.addEventListener('click', event => move(position(event)));
button('auto').onclick = () => reset(detected);
button('full').onclick = () => reset(null);
button('rotate').onclick = () => { turn = (turn + 1) % 4; update(); };
mode.onchange = update;
button('keep').onclick = () => {
  saving = true;
  status('Adding page…');
  update();
  render('save');
};
button('skip').onclick = () => next();
button('undo').onclick = () => {
  pages.pop();
  byId('pages').lastElementChild?.remove();
  show();
  status('Removed the last page.');
  if (!pages.length) button('choose').focus();
};

for (const [name, picker] of [['camera', 'capture'], ['choose', 'files']]) {
  const input = byId<HTMLInputElement>(picker);
  button(name).onclick = () => input.click();
  input.onchange = () => {
    add([...input.files ?? []]);
    input.value = '';
  };
}
const main = document.querySelector('main')!;
main.addEventListener('dragover', event => event.preventDefault());
main.addEventListener('drop', event => {
  event.preventDefault();
  add([...event.dataTransfer?.files ?? []]);
});

function pdf() {
  return new Promise<File>((resolve, reject) => {
    if (making || !pages.length || files.length) return reject(new Error('Finish reviewing your photos first.'));
    making = { resolve, reject };
    show();
    send({ type: 'pdf', pages });
  });
}
button('download').onclick = async () => {
  status('Making PDF…');
  try {
    const file = await pdf();
    const link = document.createElement('a');
    const url = link.href = URL.createObjectURL(file);
    urls.add(url);
    link.download = file.name;
    link.click();
    window.setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); }, 60_000);
    status('Downloaded scan.pdf.');
  } catch (error) {
    if (pages.length) status((error as Error).message, true);
  }
};
openIn(button('download'), ['pdf', 'inspect'], async () => ({ files: [await pdf()] }));
button('clear').onclick = () => {
  stop();
  making?.reject(new Error('Session cleared.'));
  making = undefined;
  files.length = pages.length = 0;
  byId('pages').replaceChildren();
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
  show();
  status('Session cleared.');
  button('choose').focus();
};
receive(({ files }) => add(files ?? []));
