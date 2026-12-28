import { draw, type View } from './viewer.ts';

const dots = 96 / 72;
const id = <T extends HTMLElement = HTMLElement>(name: string) => document.getElementById(name) as T;

// Shows the same spot of one page in two documents, with a movable divider.
export function comparison(failed: () => void) {
  const canvas = id<HTMLCanvasElement>('canvas');
  const slider = id<HTMLInputElement>('split');
  let before: View | undefined;
  let after: View | undefined;
  let index = 0;
  let zoom = 1;
  let center = [0.5, 0.25];
  let size = [1, 1];
  let sheets: [HTMLCanvasElement?, HTMLCanvasElement?] = [];
  let version = 0;

  async function load() {
    const turn = ++version;
    const [first, second] = [before, after];
    if (!first) return paint();
    const count = first.numPages;
    index = Math.min(index, count - 1);
    id('position').textContent = `Page ${index + 1} of ${count}`;
    id<HTMLButtonElement>('previous').disabled = index === 0;
    id<HTMLButtonElement>('next').disabled = index === count - 1;
    canvas.setAttribute('aria-label', `Page ${index + 1}${second ? ', original on the left and compressed on the right' : ''}. Use the arrow keys to move around the page.`);
    try {
      // Enough for a sharp 200% view, within what a phone can hold.
      const left = await draw(first, index, 8_000_000);
      if (turn !== version) return;
      size = [left.width * dots, left.height * dots];
      sheets = [left.canvas];
      paint();
      if (!second) return;
      const right = await draw(second, index, 8_000_000);
      if (turn !== version) return;
      sheets = [left.canvas, right.canvas];
      paint();
    } catch {
      if (turn === version) failed();
    }
  }

  function paint() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!before || !width) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const context = canvas.getContext('2d')!;
    context.scale(ratio, ratio);
    context.imageSmoothingQuality = 'high';
    const scale = zoom || Math.min((width - 24) / size[0], (height - 24) / size[1]);
    const place = (middle: number, length: number, room: number) =>
      length <= room ? (room - length) / 2 : Math.min(0, Math.max(room - length, room / 2 - middle * length));
    const [w, h] = [size[0] * scale, size[1] * scale];
    const [x, y] = [place(center[0], w, width), place(center[1], h, height)];
    const cut = after ? width * Number(slider.value) / 100 : width;
    for (const [sheet, from, to] of [[sheets[0], 0, cut], [sheets[1], cut, width]] as const) {
      if (!sheet || to <= from) continue;
      context.save();
      context.beginPath();
      context.rect(from, 0, to - from, height);
      context.clip();
      context.drawImage(sheet, x, y, w, h);
      context.restore();
    }
    if (after) {
      context.fillStyle = '#5147ce';
      context.fillRect(cut - 1.5, 0, 3, height);
    }
  }

  function pan(dx: number, dy: number) {
    const { clientWidth: width, clientHeight: height } = canvas;
    const scale = zoom || 1;
    const move = (middle: number, by: number, length: number, room: number) => {
      const edge = Math.min(0.5, room / 2 / length);
      return Math.min(1 - edge, Math.max(edge, Math.min(1 - edge, Math.max(edge, middle)) + by / length));
    };
    center = [move(center[0], dx, size[0] * scale, width), move(center[1], dy, size[1] * scale, height)];
    paint();
  }

  let held: [number, number] | undefined;
  canvas.addEventListener('pointerdown', event => {
    held = [event.clientX, event.clientY];
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!held) return;
    pan(held[0] - event.clientX, held[1] - event.clientY);
    held = [event.clientX, event.clientY];
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { held = undefined; });
  canvas.addEventListener('keydown', event => {
    const by = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[event.key];
    if (!by || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    pan(by[0], by[1]);
  });
  slider.addEventListener('input', paint);
  id('previous').addEventListener('click', () => { index--; void load(); });
  id('next').addEventListener('click', () => { index++; void load(); });
  const zooms = document.querySelectorAll<HTMLButtonElement>('[data-zoom]');
  for (const button of zooms) button.addEventListener('click', () => {
    zoom = Number(button.dataset.zoom);
    for (const other of zooms) other.setAttribute('aria-pressed', String(other === button));
    paint();
  });
  new ResizeObserver(paint).observe(canvas);

  return {
    show(first?: View, second?: View) {
      if (first !== before) index = 0;
      before = first;
      after = second;
      if (!first) {
        sheets = [];
        canvas.width = canvas.height = 0;
        canvas.removeAttribute('aria-label');
        center = [0.5, 0.25];
        slider.value = '50';
      }
      id('compare').hidden = id('before-label').hidden = id('after-label').hidden = !second;
      void load();
    },
  };
}
