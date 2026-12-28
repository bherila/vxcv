(function () {
  var root = document.documentElement;
  var STORAGE_KEY = 'vxcv-theme';
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ---- Theme switch: system (default) / light / dark ----

  function readChoice() {
    try {
      var v = localStorage.getItem(STORAGE_KEY);
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch (e) {
      return 'system';
    }
  }

  function applyChoice(choice) {
    if (choice === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', choice);

    try {
      if (choice === 'system') localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, choice);
    } catch (e) {}

    document.querySelectorAll('[data-theme-choice]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', String(btn.dataset.themeChoice === choice));
    });

    // Explicit choice pins both theme-color metas; system restores the media-matched pair.
    var colors = { light: '#F4F5F7', dark: '#0B0D12' };
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (meta) {
      var scheme = meta.media.indexOf('dark') !== -1 ? 'dark' : 'light';
      meta.content = colors[choice === 'system' ? scheme : choice];
    });
  }

  document.querySelectorAll('[data-theme-choice]').forEach(function (btn) {
    btn.addEventListener('click', function () { applyChoice(btn.dataset.themeChoice); });
  });
  applyChoice(readChoice());

  // ---- Heading decode: scrambles into "Welcome" once on load ----

  var glyphs = document.querySelector('.welcome-glyphs');
  if (glyphs && !reduceMotion.matches) {
    var target = glyphs.textContent;
    var pool = 'vxcVXC01<>/#_';
    var frame = 0;
    var timer = setInterval(function () {
      frame++;
      var out = '';
      for (var i = 0; i < target.length; i++) {
        // Each letter settles a couple of frames after the one before it.
        out += frame > 6 + i * 2 ? target[i] : pool[Math.floor(Math.random() * pool.length)];
      }
      glyphs.textContent = out;
      if (out === target) clearInterval(timer);
    }, 40);
  }

  // ---- Lit tiles: occasional accent flicker on x tiles ----
  // Must match the SVG pattern: 72px cells, 60px tiles inset 6px,
  // letter at column i / row j is "vxc"[(i + j) % 3].

  var layer = document.querySelector('.lit-layer');
  var pattern = document.getElementById('tile-pattern');
  var CELL = 72;
  var MAX_LIT = 5;
  var originX = 0;
  var originY = 0;

  // Center the grid so both edges clip evenly. The origin starts one cell
  // off-screen, so column/row 0 is always the partially visible edge cell.
  function centerGrid() {
    originX = (window.innerWidth % CELL) / 2 - CELL;
    originY = (window.innerHeight % CELL) / 2 - CELL;
    pattern.setAttribute('x', originX);
    pattern.setAttribute('y', originY);
  }
  centerGrid();
  window.addEventListener('resize', centerGrid);

  function spawn() {
    if (document.hidden || reduceMotion.matches || layer.childElementCount >= MAX_LIT) return;
    var cols = Math.ceil((window.innerWidth - originX) / CELL);
    var rows = Math.ceil((window.innerHeight - originY) / CELL);
    var j = Math.floor(Math.random() * rows);
    var i = Math.floor(Math.random() * cols);
    i += (1 - ((i + j) % 3) + 3) % 3; // nudge right to the nearest x column in this row
    if (i >= cols) i -= 3;
    if (i < 0) return;

    var tile = document.createElement('div');
    tile.className = 'lit';
    tile.textContent = 'x';
    tile.style.left = originX + i * CELL + 6 + 'px';
    tile.style.top = originY + j * CELL + 6 + 'px';
    tile.addEventListener('animationend', function () { tile.remove(); });
    layer.appendChild(tile);
  }

  if (layer) setInterval(spawn, 900);
})();

// Keep native link activation, Tab order and text editing. Read the actual
// rows on each keypress so filtering, wrapping and resizing all work alike.
function navigateRows(event, items, search) {
  const rows = [];
  for (const item of items) {
    if (!item.getClientRects().length) continue;
    if (rows.at(-1)?.[0].offsetTop !== item.offsetTop) rows.push([]);
    rows.at(-1).push(item);
  }
  const row = rows.findIndex(items => items.includes(event.target));
  if (row < 0) return;
  const column = rows[row].indexOf(event.target);
  let next;
  switch (event.key) {
    case 'ArrowLeft': next = rows[row][column - 1]; break;
    case 'ArrowRight': next = rows[row][column + 1]; break;
    case 'ArrowUp':
    case 'ArrowDown': {
      const i = row + (event.key === 'ArrowDown' ? 1 : -1);
      const adjacent = rows[i];
      if (adjacent) next = adjacent[Math.min(column, adjacent.length - 1)];
      else if (i < 0) next = search;
      break;
    }
    default: return;
  }
  event.preventDefault();
  next?.focus();
}

function bindSearch(input, list, empty) {
  const links = [...list.querySelectorAll('a')];
  function search() {
    const term = input.value.trim().toLowerCase();
    const results = links.filter(link => link.textContent.toLowerCase().includes(term));
    // Put an exact tool name before tools that merely mention it.
    const exact = results.find(link => link.querySelector('strong').textContent.toLowerCase() === term);
    for (const link of links) link.hidden = !results.includes(link);
    if (list.firstElementChild !== (exact || links[0])) {
      list.append(...links);
      if (exact) list.prepend(exact);
    }
    empty.hidden = results.length > 0;
  }
  input.addEventListener('input', search);
  input.addEventListener('keydown', event => {
    if (modified(event) || !['ArrowDown', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    const first = list.querySelector('a:not([hidden])');
    if (event.key === 'Enter') first?.click();
    else first?.focus();
  });
  return search;
}

function modified(event) {
  return event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey;
}

const filter = document.getElementById('filter');
if (filter) {
  filter.hidden = false;
  const search = bindSearch(filter, document.getElementById('tools'), document.getElementById('empty'));
  window.addEventListener('pageshow', search);
  search();
}

const finder = document.getElementById('finder');
const trigger = document.getElementById('find-tools');
const query = finder.querySelector('input');
const results = finder.querySelector('nav');
const refresh = bindSearch(query, results, finder.querySelector('[role=status]'));

function openFinder() {
  if (finder.open) {
    query.select();
    return;
  }
  query.value = '';
  refresh();
  finder.showModal();
  results.scrollTop = 0;
}

trigger.hidden = false;
if (!/Mac|iPhone|iPad/.test(navigator.platform)) trigger.querySelector('kbd').textContent = 'Ctrl K';
trigger.addEventListener('click', openFinder);
finder.querySelector('button').addEventListener('click', () => finder.close());
finder.addEventListener('click', event => {
  if (event.target.closest('a')) finder.close();
  if (event.target !== finder) return;
  const box = finder.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right ||
      event.clientY < box.top || event.clientY > box.bottom) finder.close();
});

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing) return;
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (!event.repeat) openFinder();
    return;
  }
  if (modified(event)) return;
  if (finder.open && event.key === 'Escape') {
    event.preventDefault();
    finder.close();
  } else if (event.key === '/' && filter && !finder.open && event.target !== filter) {
    event.preventDefault();
    filter.focus();
  } else if (event.key.startsWith('Arrow')) {
    if (finder.open) navigateRows(event, results.children, query);
    else if (event.target.matches('.card .app, .card .switcher')) {
      navigateRows(event, document.querySelectorAll('.card .app, .card .switcher'), filter);
    } else if (event.target.matches('button')) {
      const group = event.target.closest('.actions, .theme-switch');
      if (group) navigateRows(event, group.querySelectorAll('button:enabled'));
    }
  }
});
