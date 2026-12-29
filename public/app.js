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

  if (layer && !reduceMotion.matches) spawn();
})();

// Keep native link activation, Tab order and text editing. Read the actual
// rows on each keypress so filtering, wrapping and resizing all work alike.
function navigateRows(event, items, search) {
  const rows = [];
  const top = node => (node.closest('.entry') ?? node).offsetTop;
  for (const item of items) {
    if (!item.getClientRects().length) continue;
    if (!rows.length || top(rows.at(-1)[0]) !== top(item)) rows.push([]);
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

function modified(event) {
  return event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey;
}

const unsaved = new Map();
function readIds(key) {
  if (unsaved.has(key)) return unsaved.get(key);
  try {
    const ids = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(ids)) return ids.filter(id => typeof id === 'string');
  } catch { /* Browser storage may be blocked. */ }
  return [];
}
function writeIds(key, ids) {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
    unsaved.delete(key);
  } catch {
    unsaved.set(key, ids);
  }
}

const pinsKey = 'vxcv-pins';
const recentKey = 'vxcv-recent';
let pins = readIds(pinsKey);
let recent = readIds(recentKey);

function itemId(link) {
  return link.classList.contains('tool') ? link.pathname.slice(1) : '@' + link.hostname.split('.')[0];
}

function remember(id) {
  recent = [id, ...readIds(recentKey).filter(other => other !== id)].slice(0, 4);
  writeIds(recentKey, recent);
}

const currentTool = document.querySelector('main[data-tool]')?.dataset.tool;
if (currentTool && location.pathname === '/' + currentTool && !location.search) remember(currentTool);

// Match all words in any order, including common spellings such as Wi-Fi.
function normalize(text) {
  return text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/wi[\s‐‑-]*fi/g, 'wifi').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function bindSearch(input, lists, empty, count, category) {
  const groups = lists.map(list => ({
    list,
    items: [...list.querySelectorAll('a')].map(link => ({
      link,
      title: normalize(link.querySelector('strong').textContent),
      keywords: normalize([link.textContent, link.dataset.aliases, itemId(link)].join(' ')),
      categories: link.dataset.categories?.split(' ') ?? [],
    })),
  }));
  function search() {
    const term = normalize(input.value);
    const words = term.split(' ');
    let total = 0;
    for (const {list, items} of groups) {
      let found = 0;
      for (const {link, keywords, categories} of items) {
        link.hidden = Boolean(category?.value && !categories.includes(category.value))
          || !words.every(word => keywords.includes(word));
        if (link.parentElement.classList.contains('entry')) link.parentElement.hidden = link.hidden;
        if (!link.hidden) found++;
      }
      // Stable source order breaks ties. A title match beats a description.
      const rank = ({link, title}) => {
        if (term) return title === term ? 0 : title.includes(term) ? 1 : 2;
        if (input.id !== 'finder-search') return 2;
        const id = itemId(link);
        return pins.includes(id) ? 0 : recent.includes(id) ? 1 : 2;
      };
      const sorted = [...items].sort((a, b) => rank(a) - rank(b));
      list.append(...sorted.map(({link}) => link.closest('.entry') ?? link));
      list.hidden = !found;
      if (list.id === 'public-apps') document.getElementById('apps').hidden = list.hidden;
      total += found;
    }
    empty.hidden = total > 0;
    count.textContent = total ? total + (total === 1 ? ' match' : ' matches') : empty.textContent;
  }
  input.addEventListener('input', search);
  input.addEventListener('keydown', event => {
    if (modified(event) || !['ArrowDown', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    const first = lists.find(list => !list.hidden)?.querySelector('a:not([hidden])');
    if (event.key === 'Enter') first?.click();
    else first?.focus();
  });
  return search;
}

function directory(filter) {
  const category = document.getElementById('category');
  const tasks = document.getElementById('tasks');
  const tools = document.getElementById('tools');
  const apps = document.getElementById('public-apps');
  const shortcuts = document.getElementById('shortcuts');
  const clear = document.getElementById('clear-recent');
  const links = new Map();
  const buttons = new Map();
  function showShortcuts() {
    for (const [section, ids] of [['favorites', pins], ['recent', recent.filter(id => !pins.includes(id))]]) {
      const group = document.getElementById(section);
      group.replaceChildren(group.querySelector('strong'));
      for (const id of ids) {
        const source = links.get(id);
        if (!source) continue;
        const link = document.createElement('a');
        link.href = source.href;
        link.textContent = source.querySelector('strong').textContent;
        group.append(link);
      }
      group.hidden = !group.querySelector('a');
    }
    for (const [id, button] of buttons) {
      button.setAttribute('aria-pressed', String(pins.includes(id)));
      button.title = pins.includes(id) ? 'Unpin' : 'Pin to favorites';
    }
    clear.hidden = !recent.length;
    shortcuts.hidden = Boolean(filter.value.trim() || category.value) || !shortcuts.querySelector('a');
  }

  for (const link of document.querySelectorAll('.card a.app')) {
    const id = itemId(link);
    links.set(id, link);
    const entry = document.createElement('div');
    entry.className = 'entry';
    const star = document.createElement('button');
    star.className = 'pin';
    star.type = 'button';
    star.setAttribute('aria-label', 'Pin ' + link.querySelector('strong').textContent);
    star.append(document.getElementById('pin-icon').content.cloneNode(true));
    star.onclick = () => {
      pins = pins.includes(id) ? pins.filter(other => other !== id) : [...pins, id];
      writeIds(pinsKey, pins);
      showShortcuts();
      star.focus({preventScroll: true});
    };
    buttons.set(id, star);
    link.replaceWith(entry);
    entry.append(link, star);
  }

  const search = bindSearch(filter, [tools, apps], document.getElementById('empty'),
    document.getElementById('result-count'), category);
  const toggle = document.getElementById('task-toggle');
  category.parentElement.hidden = false;
  function showTasks(open) {
    toggle.setAttribute('aria-expanded', String(open));
    tasks.hidden = !open;
  }
  toggle.onclick = () => showTasks(tasks.hidden);
  tasks.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      showTasks(false);
      toggle.focus();
    }
  });
  category.addEventListener('change', () => {
    showTasks(false);
    search();
    showShortcuts();
  });
  filter.addEventListener('input', () => { showTasks(false); });
  function sync() {
    pins = readIds(pinsKey);
    recent = readIds(recentKey);
    showShortcuts();
  }
  window.addEventListener('pageshow', event => {
    if (event.persisted) sync();
    else search();
  });
  window.addEventListener('storage', sync);
  filter.addEventListener('input', showShortcuts);
  clear.onclick = () => {
    recent = [];
    writeIds(recentKey, recent);
    showShortcuts();
    filter.focus();
  };
  document.querySelector('a[href="#apps"]').addEventListener('click', () => {
    category.value = filter.value = '';
    filter.dispatchEvent(new Event('input'));
  });
  filter.hidden = false;
  search();
  showShortcuts();
  return showShortcuts;
}

const filter = document.getElementById('filter');
const refreshShortcuts = filter && directory(filter);
const finder = document.getElementById('finder');
const trigger = document.getElementById('find-tools');
const query = finder.querySelector('input');
const results = finder.querySelector('nav');
const refresh = bindSearch(query, [results], finder.querySelector('#finder-empty'), finder.querySelector('#finder-count'));

function openFinder() {
  if (finder.open) {
    query.focus();
    query.select();
    return;
  }
  pins = readIds(pinsKey);
  recent = readIds(recentKey);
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
    else if (event.target.matches('#tasks a')) {
      navigateRows(event, document.querySelectorAll('#tasks a'), document.getElementById('task-toggle'));
    } else if (event.target.matches('#shortcuts a')) {
      navigateRows(event, document.querySelectorAll('#shortcuts a'), filter);
    } else if (event.target.matches('.card .app, .card .switcher')) {
      navigateRows(event, document.querySelectorAll('.card .app, .card .switcher'), filter);
    } else if (event.target.matches('button')) {
      const group = event.target.closest('.actions, .theme-switch, #device');
      if (group) navigateRows(event, group.querySelectorAll('button:enabled'));
    }
  }
});

function recordVisit(event) {
  if (event.defaultPrevented || event.button > 1) return;
  const link = event.target.closest('a.app, #shortcuts a');
  if (!link) return;
  const source = [...results.children].find(item => item.href === link.href);
  if (!source) return;
  remember(itemId(source));
  // Finish native link activation before replacing any directory shortcuts.
  if (refreshShortcuts) setTimeout(refreshShortcuts, 0);
}
document.addEventListener('click', recordVisit);
document.addEventListener('auxclick', recordVisit);

if (filter) {
  function openFromApp() {
    if (location.hash !== '#find') return;
    history.replaceState(null, '', location.pathname + location.search);
    openFinder();
  }
  openFromApp();
  window.addEventListener('hashchange', openFromApp);

  const offline = document.getElementById('offline');
  const install = document.getElementById('install');
  const status = document.getElementById('device-status');
  document.getElementById('device').hidden = false;
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    install.hidden = false;
    install.onclick = () => {
      install.hidden = true;
      event.prompt();
    };
  });
  if ('serviceWorker' in navigator) {
    offline.hidden = false;
    function ready() {
      offline.disabled = true;
      offline.textContent = 'Tools saved offline';
      status.textContent = 'Apps and shared links need a connection.';
    }
    function saving() {
      offline.disabled = true;
      status.textContent = 'Saving the tools on this device…';
    }
    function failed() {
      offline.disabled = false;
      status.textContent = 'Could not save offline. Check your storage and connection, then retry.';
    }
    function watch(registration) {
      if (registration.active) return ready();
      const worker = registration.installing ?? registration.waiting;
      if (!worker) return failed();
      saving();
      worker.addEventListener('statechange', () => {
        if (worker.state === 'redundant') failed();
        if (worker.state === 'activated') ready();
      });
    }
    navigator.serviceWorker.getRegistration().then(registration => {
      if (registration) watch(registration);
    }).catch(() => {});
    offline.onclick = async () => {
      saving();
      try {
        watch(await navigator.serviceWorker.register('/sw.js', {updateViaCache: 'none'}));
      } catch { failed(); }
    };
  }
}

// This preference lives only in a host-only cookie. All visitors receive
// exactly the same HTML, including the offline copy of the privacy page.
const usageToggle = document.getElementById('count-browsers');
if (usageToggle) {
  const note = document.getElementById('usage-status');
  const prefix = '__Host-vxcv-count=';
  const blocked = () => navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || window.doNotTrack === '1';
  function refreshUsage(change = false) {
    usageToggle.disabled = true;
    const enable = usageToggle.checked;
    usageToggle.checked = false;
    if (blocked()) {
      note.textContent = 'Off because of your browser privacy signal. Clear site data to remove any earlier cookie.';
      return;
    }
    try {
      if (change) {
        const value = enable ? crypto.randomUUID() : '';
        document.cookie = prefix + value + '; Path=/; Secure; SameSite=Lax; Max-Age=' + (enable ? 2592000 : 0);
      }
      const active = document.cookie.split(';').some(cookie => cookie.trim().startsWith(prefix));
      usageToggle.checked = active;
      usageToggle.disabled = false;
      note.textContent = change && active !== enable ? 'Your browser could not save that choice. Check your cookie settings.' :
        active ? 'On for this browser. Uncheck to delete the cookie.' : 'Off. No usage cookie is set.';
    } catch {
      note.textContent = 'Your browser cannot change this cookie. Use your browser settings to clear site data.';
    }
  }
  usageToggle.addEventListener('change', () => refreshUsage(true));
  window.addEventListener('pageshow', () => refreshUsage());
  window.addEventListener('focus', () => refreshUsage());
  refreshUsage();
  document.getElementById('usage-choice').hidden = false;
}
