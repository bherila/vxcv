const rowHeight = 32;
// Browsers limit how tall an element can be. Firefox stops near 17.9 million pixels.
const maxHeight = 15_000_000;

type Source = {
  total: number;
  cell(row: number, column: number): string;
  current(row: number): boolean;
};

// A table that only holds its visible rows. The markup is
// .rows > .rows-size > .rows-window > table.
export function virtualRows(scroller: HTMLElement, source: Source, choose: (row: number) => void) {
  const size = scroller.querySelector<HTMLElement>('.rows-size')!;
  const pane = scroller.querySelector<HTMLElement>('.rows-window')!;
  const table = scroller.querySelector('table')!;
  const head = table.tHead!.rows[0];
  const body = table.tBodies[0];
  let frame = 0;
  let top = 0;
  let seen = 0;
  let settle = 0;

  const view = () => Math.max(rowHeight, scroller.clientHeight - table.tHead!.offsetHeight);
  const reach = () => Math.max(0, source.total * rowHeight - view());
  const range = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight);

  function render() {
    frame = 0;
    const height = Math.min(maxHeight, source.total * rowHeight + table.tHead!.offsetHeight);
    size.style.height = height + 'px';
    pane.style.height = Math.min(height, scroller.clientHeight) + 'px';
    top = Math.min(top, reach());
    const first = Math.floor(top / rowHeight);
    const count = Math.min(source.total - first, Math.ceil(view() / rowHeight) + 1);
    const columns = head.cells.length;
    while (body.rows.length > count) body.deleteRow(-1);
    while (body.rows.length < count) {
      const button = document.createElement('button');
      button.type = 'button';
      body.insertRow().insertCell().append(button);
    }
    for (let i = 0; i < count; i++) {
      const row = body.rows[i];
      const index = first + i;
      row.dataset.row = String(index);
      row.ariaRowIndex = String(index + 2);
      row.classList.toggle('current', source.current(index));
      while (row.cells.length > columns) row.deleteCell(-1);
      while (row.cells.length < columns) row.insertCell();
      const line = source.cell(index, 0);
      const button = row.cells[0].firstElementChild!;
      button.textContent = line;
      button.ariaLabel = 'Go to line ' + line;
      for (let column = 1; column < columns; column++) row.cells[column].textContent = source.cell(index, column);
    }
    table.ariaRowCount = String(source.total + 1);
    body.style.transform = 'translateY(' + (first * rowHeight - top) + 'px)';
    // Let columns grow while scrolling, but never shrink back and forth.
    for (const cell of head.cells) {
      const width = cell.offsetWidth;
      if (width > (parseFloat(cell.style.minWidth) || 0)) cell.style.minWidth = width + 'px';
    }
  }

  function refresh() {
    frame ||= requestAnimationFrame(render);
  }

  // Past the height limit, one pixel of the scroll bar covers several rows.
  // Small moves still travel by real pixels, and the bar catches up later.
  function align() {
    seen = Math.round(reach() ? top / reach() * range() : 0);
    scroller.scrollTop = seen;
  }

  scroller.addEventListener('scroll', () => {
    const position = scroller.scrollTop;
    const moved = position - seen;
    if (!moved) return;
    seen = position;
    const scaled = reach() > range() + 1;
    if (!scaled || Math.abs(moved) > scroller.clientHeight || position <= 0 || position >= range()) {
      top = range() ? Math.min(1, Math.max(0, position / range())) * reach() : 0;
    } else {
      top = Math.min(reach(), Math.max(0, top + moved));
      window.clearTimeout(settle);
      settle = window.setTimeout(align, 200);
    }
    refresh();
  });
  body.addEventListener('click', event => {
    const row = (event.target as Element).closest('button')?.closest('tr');
    if (row) choose(Number(row.dataset.row));
  });
  new ResizeObserver(refresh).observe(scroller);

  return {
    refresh,
    // Replace the header and return to the first row.
    columns(headers: Node[]) {
      head.replaceChildren(...headers.map(content => {
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.append(content);
        return cell;
      }));
      top = seen = scroller.scrollTop = 0;
      refresh();
    },
    reveal(row: number) {
      render();
      const start = row * rowHeight;
      if (start < top || start + rowHeight > top + view()) {
        top = Math.min(reach(), Math.max(0, start - view() / 2));
        align();
      }
      render();
    },
  };
}
