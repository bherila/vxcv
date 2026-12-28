import { draw, type View } from './viewer.ts';

export type Card = { id: number; label: string; turn: number; view?: View; image?: ImageBitmap; index: number };

// Page thumbnails. Only those near the screen are drawn, and the rest hold no pixels.
export function cards(list: HTMLElement, pick: (id: number, extend: boolean) => void) {
  const nodes = new Map<number, HTMLLIElement>();
  const current = new Map<number, Card>();
  const near = new Set<number>();
  let drawing = false;

  const watcher = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const id = Number((target as HTMLElement).dataset.id);
      if (isIntersecting) near.add(id);
      else {
        near.delete(id);
        const canvas = target.querySelector('canvas')!;
        canvas.width = canvas.height = 0;
        delete canvas.dataset.drawn;
      }
    }
    void work();
  }, { rootMargin: '400px' });

  async function work() {
    if (drawing) return;
    drawing = true;
    for (;;) {
      const id = [...near].find(id => nodes.has(id) && !nodes.get(id)!.querySelector('canvas')!.dataset.drawn);
      const card = id === undefined ? undefined : current.get(id);
      if (!card) break;
      const canvas = nodes.get(card.id)!.querySelector('canvas')!;
      canvas.dataset.drawn = 'true';
      if (card.image) {
        canvas.width = card.image.width;
        canvas.height = card.image.height;
        canvas.getContext('2d')!.drawImage(card.image, 0, 0);
      } else if (card.view) await draw(card.view, card.index, 40_000, canvas).catch(() => {});
    }
    drawing = false;
  }

  function create(card: Card) {
    const item = document.createElement('li');
    item.dataset.id = String(card.id);
    const button = document.createElement('button');
    button.type = 'button';
    const thumb = document.createElement('span');
    thumb.className = 'thumb';
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 0;
    thumb.append(canvas);
    const caption = document.createElement('span');
    caption.append(document.createElement('strong'), ' ', document.createElement('small'));
    button.append(thumb, caption);
    button.addEventListener('click', event => pick(card.id, event.shiftKey));
    item.append(button);
    watcher.observe(item);
    return item;
  }

  return {
    show(wanted: Card[], selected: Set<number>) {
      const focused = document.activeElement?.closest('li')?.dataset.id;
      current.clear();
      for (const card of wanted) current.set(card.id, card);
      for (const [id, node] of nodes) if (!current.has(id)) {
        watcher.unobserve(node);
        near.delete(id);
        nodes.delete(id);
      }
      const items = wanted.map((card, i) => {
        let node = nodes.get(card.id);
        if (!node) nodes.set(card.id, node = create(card));
        const button = node.querySelector('button')!;
        button.setAttribute('aria-pressed', String(selected.has(card.id)));
        button.setAttribute('aria-label', `Position ${i + 1}, ${card.label}${card.turn ? `, rotated ${card.turn} degrees` : ''}`);
        node.querySelector('strong')!.textContent = String(i + 1);
        node.querySelector('small')!.textContent = card.label;
        node.querySelector('canvas')!.style.rotate = card.turn + 'deg';
        return node;
      });
      if (items.length !== list.children.length || items.some((item, i) => list.children[i] !== item)) {
        list.replaceChildren(...items);
        if (focused) nodes.get(Number(focused))?.querySelector('button')!.focus();
      }
      void work();
    },
  };
}
