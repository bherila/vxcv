import { byId } from '../lib/ui.ts';
import { centered, fitted, moved, previewSide, resized, type Corner, type Rect } from './shape.ts';

type Box = { rect: Rect; ratio: number; width: number; height: number };

// Shows the original beside its copy with a movable divider, or the original with a crop box.
export function viewer() {
  const canvas = byId<HTMLCanvasElement>('canvas');
  const slider = byId<HTMLInputElement>('split');
  const frame = byId('crop');
  let before: ImageBitmap | undefined;
  let after: ImageBitmap | undefined;
  let box: Box | undefined;
  let area: Rect = { x: 0, y: 0, width: 1, height: 1 };

  function paint() {
    const { clientWidth: width, clientHeight: height } = canvas;
    const density = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    // The crop box works before its picture has loaded, so slow devices can start right away.
    const size = before ?? (box && fitted(box.width, box.height, previewSide));
    if (!size || !width) return;
    const context = canvas.getContext('2d')!;
    context.scale(density, density);
    context.imageSmoothingQuality = 'high';
    const scale = Math.min(1, (width - 44) / size.width, (height - 44) / size.height);
    const [w, h] = [size.width * scale, size.height * scale];
    area = { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
    const cut = area.x + (after && !box ? w * Number(slider.value) / 100 : w);
    for (const [picture, from, to] of [[before, area.x, cut], [after, cut, area.x + w]] as const) {
      if (!picture || to <= from) continue;
      context.save();
      context.beginPath();
      context.rect(from, 0, to - from, height);
      context.clip();
      context.drawImage(picture, area.x, area.y, w, h);
      context.restore();
    }
    if (box) return paintBox(context);
    if (!after) return;
    context.fillStyle = '#5147ce';
    context.fillRect(cut - 1.5, area.y - 12, 3, h + 24);
    context.beginPath();
    context.arc(cut, area.y + h / 2, 11, 0, 7);
    context.fill();
  }

  function paintBox(context: CanvasRenderingContext2D) {
    const { rect, width } = box!;
    const scale = area.width / width;
    const [x, y, w, h] = [area.x + rect.x * scale, area.y + rect.y * scale, rect.width * scale, rect.height * scale];
    context.fillStyle = 'rgb(15 23 42 / .6)';
    context.beginPath();
    context.rect(area.x, area.y, area.width, area.height);
    context.rect(x, y, w, h);
    context.fill('evenodd');
    Object.assign(frame.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
    byId('crop-size').textContent = `${rect.width.toLocaleString('en')} × ${rect.height.toLocaleString('en')} px`;
  }

  function change(from: Rect, corner: string | undefined, dx: number, dy: number) {
    if (!box) return;
    const { ratio, width, height } = box;
    box.rect = corner ? resized(from, corner as Corner, dx, dy, ratio, width, height) : moved(from, dx, dy, width, height);
    paint();
  }
  for (const part of frame.querySelectorAll('button')) {
    let held: { x: number; y: number; rect: Rect } | undefined;
    part.addEventListener('pointerdown', event => {
      if (!box) return;
      held = { x: event.clientX, y: event.clientY, rect: box.rect };
      part.setPointerCapture(event.pointerId);
    });
    part.addEventListener('pointermove', event => {
      if (!held || !box) return;
      const scale = box.width / area.width;
      change(held.rect, part.dataset.corner, (event.clientX - held.x) * scale, (event.clientY - held.y) * scale);
    });
    for (const type of ['pointerup', 'pointercancel']) part.addEventListener(type, () => { held = undefined; });
    part.addEventListener('keydown', event => {
      const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!by || !box || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const step = Math.max(1, Math.round(Math.max(box.width, box.height) / 100)) * (event.shiftKey ? 10 : 1);
      change(box.rect, part.dataset.corner, by[0] * step, by[1] * step);
    });
  }

  function slide(event: PointerEvent) {
    slider.value = String((event.clientX - canvas.getBoundingClientRect().left - area.x) / area.width * 100);
    paint();
  }
  canvas.addEventListener('pointerdown', event => {
    if (box || !after) return;
    canvas.setPointerCapture(event.pointerId);
    slide(event);
  });
  canvas.addEventListener('pointermove', event => { if (canvas.hasPointerCapture(event.pointerId)) slide(event); });
  slider.addEventListener('input', paint);
  new ResizeObserver(paint).observe(canvas);

  return {
    show(first?: ImageBitmap, second?: ImageBitmap) {
      if (first !== before) before?.close();
      if (second !== after) after?.close();
      before = first;
      after = second;
      paint();
    },
    // Starts, changes or ends cropping. Sizes are those of the whole upright image.
    crop(next?: Box) {
      box = next;
      frame.hidden = !next;
      paint();
    },
    shape(ratio: number) {
      if (!box) return;
      box = { ...box, ratio, rect: centered(ratio, box.width, box.height) };
      paint();
    },
    box: () => box?.rect,
  };
}
