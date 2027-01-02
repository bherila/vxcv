import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Kind } from './changes.ts';
import { boxes, type Box, type Reading, type Word } from './words.ts';

// Draws a page at about this many pixels, whatever its paper size.
export type Draw = (doc: PDFDocumentProxy, index: number, pixels: number) => Promise<{ canvas: HTMLCanvasElement }>;
export type Mark = { id: number; kind: Kind; words: Word[] };
type Sheet = { node: HTMLElement; layer: HTMLElement; pixels: number };

const percent = (value: number) => Math.round(value * 1e4) / 100 + '%';

// One document: a scrolling column of pages with highlights. Only pages near the
// view are drawn. The rest keep their size and hold no pixels.
export function pane(scroller: HTMLElement, draw: Draw, pick: (id: number) => void, moved: () => void) {
  let doc: PDFDocumentProxy | undefined;
  let reading: Reading | undefined;
  let sheets: Sheet[] = [];
  let marks: Mark[] = [];
  let hidden = new Set<Kind>();
  let current: { id: number; page: number; top: number } | undefined;
  let found = new Map<number, [Mark, Box[]][]>();
  let places = new Map<number, Mark[]>();
  const near = new Set<number>();
  let drawing = false;
  let session = 0;

  const watcher = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const index = Number((target as HTMLElement).dataset.page);
      const sheet = sheets[index];
      if (sheet?.node !== target) continue;
      if (isIntersecting) {
        near.add(index);
        paint(index);
      } else {
        near.delete(index);
        release(sheet);
        sheet.layer.replaceChildren();
      }
    }
    void work();
  }, { root: scroller, rootMargin: '600px' });

  function release(sheet: Sheet) {
    const canvas = sheet.node.querySelector('canvas');
    if (canvas) canvas.width = canvas.height = 0;
    canvas?.remove();
    sheet.pixels = 0;
  }

  const wanted = ({ node }: Sheet) => Math.min(8_000_000, node.clientWidth * node.clientHeight * Math.min(2, devicePixelRatio || 1) ** 2);

  async function work() {
    if (drawing) return;
    drawing = true;
    for (;;) {
      // Start with the page in the middle of the view.
      const middle = scroller.scrollTop + scroller.clientHeight / 2;
      const [index] = [...near].filter(index => {
        const pixels = wanted(sheets[index]!);
        return pixels > 0 && Math.abs(Math.log(pixels / (sheets[index]!.pixels || 1))) > .1;
      }).sort((a, b) => Math.abs(sheets[a]!.node.offsetTop - middle) - Math.abs(sheets[b]!.node.offsetTop - middle));
      if (index === undefined || !doc) break;
      const sheet = sheets[index]!;
      const turn = session;
      sheet.pixels = wanted(sheet);
      try {
        const { canvas } = await draw(doc, index, sheet.pixels);
        if (turn !== session || !near.has(index)) {
          canvas.width = canvas.height = 0;
          if (turn === session) sheet.pixels = 0;
          continue;
        }
        const pixels = sheet.pixels;
        release(sheet);
        sheet.pixels = pixels;
        canvas.role = 'img';
        canvas.ariaLabel = 'Page ' + (index + 1);
        sheet.node.prepend(canvas);
      } catch {
        // The page stays white. Its highlights still show where changes are.
      }
    }
    drawing = false;
  }

  function paint(index: number) {
    const sheet = sheets[index];
    if (!sheet || !near.has(index) || !reading) return;
    const { width, height } = reading.pages[index]!;
    if (!found.has(index)) {
      found.set(index, (places.get(index) ?? []).map(mark => [mark, boxes(mark.words.filter(word => word.parts.some(part => part.run.page === index))).filter(box => box.page === index)]));
    }
    const nodes: HTMLElement[] = [];
    for (const [{ id, kind }, list] of found.get(index)!) if (!hidden.has(kind)) for (const box of list) {
      const node = document.createElement('i');
      node.className = 'pc-mark pc-' + kind;
      node.classList.toggle('pc-current', id === current?.id);
      node.dataset.id = String(id);
      node.style.left = percent((box.left - 1) / width);
      node.style.top = percent(box.top / height);
      node.style.width = percent((box.right - box.left + 2) / width);
      node.style.height = percent((box.bottom - box.top) / height);
      nodes.push(node);
    }
    // Nothing to highlight on this side, so show where the other side differs.
    if (current?.page === index && !marks.some(mark => mark.id === current!.id)) {
      const node = document.createElement('i');
      node.className = 'pc-gap';
      node.style.top = percent(current.top);
      nodes.push(node);
    }
    sheet.layer.replaceChildren(...nodes);
  }
  const repaint = () => { for (const index of near) paint(index); };

  scroller.addEventListener('click', event => {
    const { id } = (event.target as HTMLElement).dataset;
    if (id) pick(Number(id));
  });
  scroller.addEventListener('scroll', moved);
  const resized = new ResizeObserver(() => void work());

  function clear() {
    session++;
    watcher.disconnect();
    resized.disconnect();
    near.clear();
    for (const sheet of sheets) release(sheet);
    sheets = [];
    marks = [];
    found = new Map();
    places = new Map();
    doc = reading = current = undefined;
    scroller.replaceChildren();
    scroller.scrollTop = scroller.scrollLeft = 0;
  }

  return {
    clear,
    show(next: PDFDocumentProxy, words: Reading, list: Mark[]) {
      clear();
      doc = next;
      reading = words;
      marks = list;
      // Highlights of a moved passage go below the edits inside it.
      for (const mark of [...list].sort((a, b) => Number(b.kind === 'moved') - Number(a.kind === 'moved'))) {
        for (const page of new Set(mark.words.flatMap(word => word.parts.map(part => part.run.page)))) {
          const others = places.get(page);
          if (others) others.push(mark);
          else places.set(page, [mark]);
        }
      }
      sheets = words.pages.map(({ width, height }, index) => {
        const node = document.createElement('div');
        node.className = 'pc-sheet';
        node.dataset.page = String(index);
        node.style.aspectRatio = width + ' / ' + height;
        const layer = document.createElement('div');
        layer.ariaHidden = 'true';
        node.append(layer);
        return { node, layer, pixels: 0 };
      });
      scroller.replaceChildren(...sheets.map(sheet => sheet.node));
      for (const { node } of sheets) watcher.observe(node);
      // Zooming and resizing both change the size of a page.
      if (sheets[0]) resized.observe(sheets[0].node);
    },
    hide(kinds: Set<Kind>) {
      hidden = kinds;
      repaint();
    },
    // Scroll to a change, or to the place where the other side has one.
    reveal(id: number, page: number, top: number, left: number) {
      current = { id, page, top };
      const sheet = sheets[page];
      if (sheet) {
        scroller.scrollTop = sheet.node.offsetTop + sheet.node.offsetHeight * top - scroller.clientHeight * .3;
        scroller.scrollLeft = sheet.node.offsetLeft + sheet.node.offsetWidth * left - scroller.clientWidth / 2;
      }
      repaint();
    },
    // Positions count pages: 2.5 is the middle of the third page.
    position() {
      const line = scroller.scrollTop + scroller.clientHeight * .3;
      let [low, high] = [0, sheets.length - 1];
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (sheets[middle]!.node.offsetTop <= line) low = middle;
        else high = middle - 1;
      }
      const node = sheets[low]?.node;
      return node ? low + Math.min(1, Math.max(0, (line - node.offsetTop) / node.offsetHeight)) : 0;
    },
    scrollTo(position: number) {
      const index = Math.min(sheets.length - 1, Math.floor(position));
      const node = sheets[index]?.node;
      if (node) scroller.scrollTop = node.offsetTop + node.offsetHeight * (position - index) - scroller.clientHeight * .3;
    },
  };
}
