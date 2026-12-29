import './images.css';
import type { Copy, Edit, Facts, Settings } from './images/image-worker.ts';
import { formats, type Format } from './images/metadata.ts';
import { rename, unique } from './images/names.ts';
import { pool, stopped } from './images/pool.ts';
import { fitted, matrix, posed, stored, turned } from './images/shape.ts';
import { viewer } from './images/view.ts';
import { openIn, receive } from './lib/transfer.ts';
import { byId, status } from './lib/ui.ts';

type Image = {
  file: File; facts: Facts; edit: Edit; own?: Settings; card: HTMLButtonElement;
  copy?: Copy; run?: { stop: () => void }; problem?: string; kept?: boolean; // kept: hand out the original
};

let images: Image[] = [];
let current: Image | undefined;
let opening = 0;
let session = 0; // rises when the visitor clears, so late results are dropped
let waiting = new Set<Image>(); // images whose settings just changed
let timer = 0;
let looking: { stop: () => void } | undefined;
let saving = false;
let whenDone: (() => void)[] = [];

const root = document.querySelector<HTMLElement>('main')!;
const button = (id: string) => byId<HTMLButtonElement>(id);
const input = (id: string) => byId<HTMLInputElement>(id);
const shared = byId<HTMLFieldSetElement>('shared');
const own = byId<HTMLFieldSetElement>('own');
const targets = ['pdf', 'inspect'];
const urls = new Set<string>();
const view = viewer();
// A few at a time, but only one when a picture is large enough to fill a phone's memory.
const together = Math.min(3, Math.ceil((navigator.hardwareConcurrency || 2) / 2));
const workers = pool(() => images.some(({ facts }) => facts.width * facts.height > 24e6) ? 1 : together);

const count = (n: number, word: string) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;
const bytes = (n: number) => n < 999_500 ? Math.max(1, Math.round(n / 1000)) + ' KB' : (n / 1e6).toFixed(1) + ' MB';
const pixels = (size: { width: number; height: number }) => `${size.width.toLocaleString('en')} × ${size.height.toLocaleString('en')} px`;

// ---- Open images ----

const picker = input('files');
for (const id of ['choose', 'add']) button(id).addEventListener('click', () => picker.click());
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
document.addEventListener('paste', event => {
  const files = [...event.clipboardData?.files ?? []];
  if (!files.length) return;
  event.preventDefault();
  void add(files);
});

async function add(files: File[]) {
  if (!files.length) return;
  opening++;
  const turn = session;
  const problems: string[] = [];
  status(`Opening ${count(files.length, 'image')}…`);
  byId('opening').textContent = byId('feedback').textContent;
  const opened = files.map(file => {
    const { result } = workers.run('open', { file }, () => 0);
    result.catch(() => {}); // handled in order below
    return { file, result };
  });
  for (const { file, result } of opened) {
    try {
      const facts = await result;
      if (turn !== session) return;
      const image: Image = { file, facts, edit: { turn: 0, crop: null }, card: card() };
      image.card.addEventListener('click', () => select(image));
      images.push(image);
      drawCard(image);
      const item = document.createElement('li');
      item.append(image.card);
      byId('cards').append(item);
      refresh([image]);
      if (!current) select(image);
    } catch (error) {
      if (turn !== session) return;
      problems.push(error instanceof Error && error.message === 'heic'
        ? `${file.name} is a HEIC photo, which this browser can’t open. Use Safari, or export it as JPEG first.`
        : `${file.name} did not open. It may be damaged, too large or a kind of file this browser can’t show.`);
    }
  }
  opening--;
  status(problems.join(' '), problems.length > 0);
  byId('opening').textContent = images.length ? '' : problems.join(' ');
  show();
}
receive(({ files = [] }) => void add(files));

button('clear').addEventListener('click', () => {
  session++;
  workers.clear();
  window.clearTimeout(timer);
  for (const { facts } of images) facts.thumb.close();
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
  waiting.clear();
  images = [];
  opening = 0;
  current = looking = undefined;
  saving = false;
  byId('cards').replaceChildren();
  view.crop();
  view.show();
  status();
  show();
  button('choose').focus();
});

// ---- Settings ----

const field = (from: HTMLFieldSetElement, name: string) => from.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
const read = (from: HTMLFieldSetElement): Settings => ({
  side: Number(field(from, 'side').value), format: field(from, 'format').value as Format,
  quality: Number(field(from, 'quality').value), limit: Number(field(from, 'limit').value),
});
const settings = (image: Image) => image.own ?? read(shared);

own.append(...[...shared.children].slice(1).map(child => child.cloneNode(true)));
for (const form of [shared, own]) form.addEventListener('input', () => {
  showSettings(form);
  if (form === own) current!.own = read(own);
  refresh(form === own ? [current!] : images.filter(image => !image.own));
});

function fill(form: HTMLFieldSetElement, values: Settings) {
  for (const [name, value] of Object.entries(values)) field(form, name).value = String(value);
  showSettings(form);
}

function showSettings(form: HTMLFieldSetElement) {
  const { format, quality, limit } = read(form);
  const part = (name: string) => form.querySelector<HTMLElement>(`[data-${name}]`)!;
  (form.elements.namedItem('level') as unknown as HTMLOutputElement).value = String(quality);
  part('lossy').hidden = format === 'png';
  part('quality').hidden = format === 'png' || limit > 0;
  part('note').textContent = [
    format === 'png' && 'PNG keeps every pixel, so it has no quality setting or size limit. Photos get large.',
    format === 'avif' && 'AVIF makes the smallest files but takes much longer. The first one loads a larger encoder.',
    format !== 'png' && limit > 0 && 'Each copy gets the highest quality that fits.',
  ].filter(Boolean).join(' ');
}
showSettings(shared);

input('strip').addEventListener('change', () => refresh(images.filter(image => image.facts.detailed)));
input('override').addEventListener('change', () => {
  if (!current) return;
  if (input('override').checked) {
    current.own = read(shared);
    fill(own, current.own);
    return show();
  }
  delete current.own;
  refresh([current]);
});

// ---- Make copies ----

function refresh(changed: Image[]) {
  for (const image of changed) {
    image.run?.stop();
    image.run = image.copy = image.problem = image.kept = undefined;
    waiting.add(image);
  }
  // Wait for a slider to rest.
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    for (const image of waiting) void convert(image);
    waiting.clear();
  }, 150);
  show();
}

async function convert(image: Image) {
  const { file, edit } = image;
  const run = workers.run('convert', { file, edit, settings: settings(image), keep: !input('strip').checked },
    () => image === current ? -1 : 1 + images.indexOf(image));
  image.run = run;
  try {
    const copy = await run.result;
    if (image.run !== run) return;
    image.copy = copy;
  } catch (error) {
    if (image.run !== run || stopped(error)) return;
    image.problem = error instanceof Error && error.message || 'This copy could not be made. Try a smaller longest side or another format.';
  }
  image.run = undefined;
  if (image === current) void look();
  show();
}

const output = (image: Image) => image.kept ? image.file : image.copy?.blob;
const ready = () => !opening && images.length > 0 && images.every(image => image.copy || image.problem);

function results() {
  const made = images.filter(image => image.copy);
  const names = unique(made.map(image => rename(image.file.name, image.copy!.blob.type === 'image/jpeg' ? 'jpg' : image.copy!.blob.type.slice(6))));
  return made.map((image, i) => new File([output(image)!], names[i], { type: image.copy!.blob.type }));
}

// ---- Show results ----

function show() {
  const open = images.length > 0;
  byId('start').hidden = open;
  byId('bar').hidden = byId('work').hidden = byId('cards').hidden = !open;
  if (open) {
    showTotals();
    showStrip();
    showCurrent();
    for (const image of images) showCard(image);
  }
  // PDF opens only these two kinds.
  targets.splice(0, targets.length, ...images.some(image => !['jpg', 'png'].includes(settings(image).format)) ? [] : ['pdf'],
    'inspect', 'scanner', ...images.length === 1 ? ['ocr', 'color'] : []);
  if (!open || ready()) {
    for (const done of whenDone) done();
    whenDone = [];
  }
}

const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);

function showTotals() {
  const before = sum(images.map(image => image.file.size));
  const small = document.createElement('small');
  const strong = document.createElement('strong');
  strong.textContent = count(images.length, 'image');
  small.textContent = ' ' + bytes(before);
  byId('name').replaceChildren(strong, small);

  const made = images.filter(image => image.copy);
  const done = ready();
  const progress = byId<HTMLProgressElement>('progress');
  // Hiding it any other way would move the slider while someone drags it.
  progress.style.visibility = done ? 'hidden' : '';
  progress.max = images.length;
  progress.value = images.length - images.filter(image => !image.copy && !image.problem).length;
  const failed = images.length - made.length;
  const label = made.length === 1 ? 'Download image' : `Download ${count(done ? made.length : images.length, 'image')}`;
  button('download').textContent = label;
  button('download').disabled = !done || !made.length || saving;
  const verdict = byId('verdict');
  if (!done) {
    byId('headline').textContent = images.length === 1 ? 'Making the copy…' : `Making ${images.length} copies…`;
    verdict.textContent = '';
    return;
  }
  const originals = sum(made.map(image => image.file.size));
  const after = sum(made.map(image => output(image)!.size));
  const saved = Math.round((1 - after / originals) * 100);
  const over = made.filter(image => image.copy!.over).length;
  byId('headline').textContent = made.length ? bytes(after) : 'No copies';
  verdict.className = failed || over || saved < 0 ? 'error' : 'good';
  verdict.textContent = [
    made.length > 0 && (saved > 0 ? `${saved}% smaller than ${bytes(originals)}.`
      : saved < 0 ? `Larger than your ${bytes(originals)} original${made.length === 1 ? '' : 's'}. Try JPEG, a lower quality or a smaller size.`
        : `About the same size as your original${made.length === 1 ? '' : 's'}.`),
    over > 0 && (images.length === 1 ? 'It is over the limit.' : `${over} ${over === 1 ? 'copy is' : 'copies are'} over the limit.`),
    failed > 0 && `${count(failed, 'image')} could not be converted.`,
  ].filter(Boolean).join(' ');
}

function showStrip() {
  const strip = input('strip').checked;
  const located = images.filter(image => image.facts.located);
  const kept = located.filter(image => settings(image).format !== 'avif');
  const detailed = images.filter(image => image.facts.detailed).length;
  const text = byId('strip-text');
  text.classList.toggle('error', !strip && kept.length > 0);
  const photos = (n: number) => count(n, 'photo');
  text.textContent = strip
    ? located.length ? `${photos(located.length)} say${located.length === 1 ? 's where it was' : ' where they were'} taken. The ${located.length === 1 ? 'copy' : 'copies'} won’t.`
      : detailed ? `${count(detailed, 'image')} hold${detailed === 1 ? 's' : ''} details such as the camera, date or editing app. The ${detailed === 1 ? 'copy' : 'copies'} won’t.`
        : 'No such details found.'
    : kept.length ? `The ${kept.length === 1 ? 'copy of 1 photo will say where it was' : `copies of ${photos(kept.length)} will say where they were`} taken.`
      : located.length ? 'AVIF copies made here can’t hold these details, so they are left out.'
        : 'Copies keep camera details where the format allows it. No location found.';
}

function untouched({ facts, edit, copy }: Image) {
  return !edit.turn && !edit.crop && copy?.blob.type === formats[facts.kind as Format]?.type && copy.width === facts.width && copy.height === facts.height;
}

// What a visitor should know about one copy. The short form fits on its card.
function remarks(image: Image): [short: string, long: string][] {
  const { copy, file, facts, problem } = image;
  if (problem) return [['No copy', problem]];
  if (!copy || image.kept) return image.kept ? [['Original kept', 'This download is your original file, unchanged.']] : [];
  const { name } = formats[settings(image).format];
  const larger = copy.blob.size > file.size;
  return ([
    copy.over && ['Over the limit', `Even the lowest quality is ${bytes(copy.blob.size)}, which is over your limit. Choose a smaller longest side.`],
    larger && ['Larger', `This copy is larger than the original, ${bytes(file.size)}.`],
    facts.animated && ['First frame only', 'This image is animated. The copy has only its first frame.'],
    copy.flattened && ['White background', 'Transparent areas turned white, because JPEG has no transparency.'],
    copy.left && ['Details left out', `This ${name} copy can’t hold the camera details, so they are left out.`],
  ] as const).filter(remark => remark !== false) as [string, string][];
}

function showCurrent() {
  if (!current) return;
  const { facts, edit, copy, file } = current;
  const box = view.box();
  byId('compare').hidden = byId('before-label').hidden = byId('after-label').hidden = Boolean(box);
  byId('edit').hidden = Boolean(box);
  byId('cropping').hidden = byId('crop-help').hidden = !box;
  byId('before-label').textContent = 'Original ' + bytes(file.size);
  byId('after-label').textContent = current.problem ? 'No copy' : copy ? `Copy ${bytes(output(current)!.size)}` : 'Working…';
  byId('selected-name').textContent = file.name;
  const from = pixels(facts);
  byId('info').textContent = copy
    ? `${from} → ${pixels(copy)}${settings(current).limit && settings(current).format !== 'png' && !current.kept ? `, quality ${copy.quality}` : ''}` : from;
  byId('canvas').setAttribute('aria-label', copy && !box ? `${file.name}, original on the left and copy on the right` : file.name);
  button('reset').disabled = !edit.turn && !edit.crop;
  button('download-one').hidden = images.length === 1;
  button('download-one').disabled = !copy;
  input('override').checked = Boolean(current.own);
  own.hidden = !current.own;
  byId('notes').replaceChildren(...remarks(current).map(([, text]) => Object.assign(document.createElement('li'), { textContent: text })));
  // Only offer the original when a copy brings nothing else.
  const offer = Boolean(copy) && untouched(current) && copy!.blob.size >= file.size && !(input('strip').checked && facts.detailed);
  button('keep-original').hidden = !offer;
  button('keep-original').textContent = current.kept ? 'Use the new copy' : 'Use the original instead';
}

function card() {
  const made = document.createElement('button');
  made.type = 'button';
  const name = document.createElement('strong');
  made.append(document.createElement('canvas'), name, document.createElement('span'), document.createElement('small'));
  return made;
}

function showCard(image: Image) {
  const [, name, sizes, notes] = image.card.children;
  image.card.setAttribute('aria-pressed', String(image === current));
  name.textContent = image.file.name;
  sizes.textContent = `${bytes(image.file.size)} → ${image.problem ? '–' : image.copy ? bytes(output(image)!.size) : '…'}`;
  notes.textContent = [image.own && 'Own settings', ...remarks(image).map(([short]) => short)].filter(Boolean).join(' · ');
}

// The small picture on a card follows crops and turns without going back to the file.
function drawCard({ card, facts, edit: { turn, crop } }: Image) {
  const pose = { flip: false, turn };
  const part = stored(crop ?? { x: 0, y: 0, ...posed(facts.width, facts.height, turn) }, pose, facts.width, facts.height);
  const scale = facts.thumb.width / facts.width;
  const size = fitted(part.width * scale, part.height * scale, 320);
  const canvas = card.querySelector('canvas')!;
  Object.assign(canvas, posed(size.width, size.height, turn));
  const context = canvas.getContext('2d')!;
  context.setTransform(...matrix(pose, size.width, size.height));
  context.drawImage(facts.thumb, part.x * scale, part.y * scale, part.width * scale, part.height * scale, 0, 0, size.width, size.height);
}

// ---- The selected image ----

function select(image: Image | undefined) {
  if (image === current) return;
  current = image;
  view.crop();
  view.show();
  if (image?.own) fill(own, image.own);
  if (image) void look();
  show();
}

async function look() {
  looking?.stop();
  const image = current!;
  const cropping = view.box();
  const run = looking = workers.run('look', {
    file: image.file, edit: cropping ? { ...image.edit, crop: null } : image.edit, copy: cropping ? undefined : output(image),
  }, () => -2);
  try {
    const { before, after } = await run.result;
    if (run === looking) view.show(before, after);
    else for (const late of [before, after]) late?.close();
  } catch (error) {
    if (run === looking && !stopped(error)) status('The preview could not be drawn.', true);
  }
}

function edit(change: Edit) {
  current!.edit = change;
  drawCard(current!);
  view.show();
  void look();
  refresh([current!]);
}

button('rotate').addEventListener('click', () => {
  const { edit: { turn, crop }, facts } = current!;
  edit({ turn: (turn + 90) % 360, crop: crop && turned(crop, posed(facts.width, facts.height, turn).height) });
});
button('reset').addEventListener('click', () => {
  edit({ turn: 0, crop: null });
  button('start-crop').focus();
});
button('remove').addEventListener('click', () => {
  const at = images.indexOf(current!);
  if (images.length === 1) return button('clear').click();
  const [{ run, facts, card }] = images.splice(at, 1);
  run?.stop();
  waiting.delete(current!);
  facts.thumb.close();
  card.parentElement!.remove();
  select(images[Math.min(at, images.length - 1)]);
  current!.card.focus();
});
button('keep-original').addEventListener('click', () => {
  current!.kept = !current!.kept;
  void look();
  show();
});

const shapes = [...document.querySelectorAll<HTMLButtonElement>('[data-ratio]')];
function shape(ratio: string) {
  for (const button of shapes) button.setAttribute('aria-pressed', String(button.dataset.ratio === ratio));
  const [across, down = 1] = ratio.split('/').map(Number);
  return across / down;
}
for (const button of shapes) button.addEventListener('click', () => view.shape(shape(button.dataset.ratio!)));

button('start-crop').addEventListener('click', () => {
  const { facts, edit: { turn, crop } } = current!;
  const whole = posed(facts.width, facts.height, turn);
  view.show();
  view.crop({ rect: crop ?? { x: 0, y: 0, ...whole }, ratio: shape('0'), ...whole });
  void look();
  show();
  button('crop-move').focus();
});
function endCrop(apply: boolean) {
  const box = view.box()!;
  const { facts, edit: { turn } } = current!;
  const whole = posed(facts.width, facts.height, turn);
  view.crop();
  if (apply) edit({ turn, crop: box.width === whole.width && box.height === whole.height ? null : box });
  else {
    view.show();
    void look();
    show();
  }
  button('start-crop').focus();
}
button('apply-crop').addEventListener('click', () => endCrop(true));
button('cancel-crop').addEventListener('click', () => endCrop(false));
byId('work').addEventListener('keydown', event => {
  if (event.key === 'Escape' && view.box()) endCrop(false);
});

// ---- Hand out copies ----

function save(file: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  urls.add(link.href);
  link.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(link.href);
    urls.delete(link.href);
  }, 60_000);
  status(`Download started: ${name}. Your originals are unchanged.`);
}

button('download-one').addEventListener('click', () => {
  const file = results()[images.filter(image => image.copy).indexOf(current!)];
  save(file, file.name);
});
button('download').addEventListener('click', async () => {
  const files = results();
  if (files.length === 1) return save(files[0], files[0].name);
  const turn = session;
  saving = true;
  show();
  status('Making the zip…');
  try {
    const zip = await workers.run('zip', { files, names: files.map(file => file.name) }, () => -3).result;
    if (turn === session) save(zip, 'images.zip');
  } catch {
    if (turn === session) status('These images are too much for one zip on this device. Download them one at a time.', true);
  }
  if (turn !== session) return;
  saving = false;
  show();
});
openIn(button('download'), targets, () => {
  if (!images.length || ready()) return { files: results() };
  return new Promise(resolve => whenDone.push(() => resolve({ files: results() })));
});
