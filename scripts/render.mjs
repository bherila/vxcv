import { tools } from './tools.mjs';
import { readFileSync } from 'node:fs';

// Only these paths are ever included in the SVG. Configuration supplies an icon name.
const icons = {
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  label: 'M3 5h18v14H3zM6 9h6m-6 3h9m-9 3h6m4-7h2v2h-2z',
  gift: 'M2 8h20v4H2zM4 12v9h16v-9M12 8v13m0-13C0 8 6-4 12 8c6-12 12 0 0 0z',
  map: 'M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2zM9 3v15m6-12v15',
  train: 'M5 6q0-3 3-3h8q3 0 3 3v9q0 3-3 3H8q-3 0-3-3zM5 11h14m-7-8v8M8 15h1m6 0h1M8 18l-3 3m11-3 3 3',
};
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escape(value) {
  return value.replace(/[&<>"']/g, (char) => entities[char]);
}

function link(value, site) {
  const url = typeof value === 'string' && URL.parse(value);
  if (!url || !/^https:\/\//i.test(value) || url.protocol !== 'https:' || url.username || url.password || /[\s\\]/u.test(value)) {
    throw new Error('Expected a public HTTPS URL without credentials.');
  }
  if (site) {
    const [label, ...domain] = url.hostname.split('.');
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label) || domain.join('.') !== site || url.href !== url.origin + '/' || url.port) {
      throw new Error('App URLs must point to the root of a site subdomain.');
    }
  }
  return escape(url.href);
}

function label(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Each app needs a name and description.');
  return escape(value.trim());
}

export function render(list, switcher, site = 'vxcv.com', toolPage = null) {
  let apps;
  try {
    apps = JSON.parse(list);
  } catch {
    throw new Error('PUBLIC_APPS_JSON must be valid JSON.');
  }
  if (!Array.isArray(apps) || !apps.length) throw new Error('Provide at least one public app.');
  const seen = new Set();
  const links = apps.map(({ name, description, url, icon = 'grid' }) => {
    const href = link(url, site);
    if (seen.has(href)) throw new Error('Duplicate application URL.');
    seen.add(href);
    if (typeof icon !== 'string' || !Object.hasOwn(icons, icon)) throw new Error('Unknown app icon.');
    return `<a class="app" href="${href}">
          <svg class="app-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[icon]}"/></svg>
          <span><strong>${label(name)}</strong><small>${label(description)}</small></span>
          <svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M6 5h13v13"/></svg>
        </a>`;
  });
  const picker = `<nav aria-label="Apps" id="public-apps">
        ${links.join('\n        ')}
      </nav>
      <a class="switcher" href="${link(switcher)}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4h9v16h-9M3 12h11m-5-5 5 5-5 5"/></svg>
        Sign in to switch apps
      </a>`;
  const finder = toolLinks() + links.map(html => html.replace('class="app"', 'class="app external"')).join('');
  const template = toolPage ?? readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  if (!toolPage && !template.includes('<!-- picker -->')) throw new Error('Missing app picker placeholder.');
  const marker = /<!-- finder-links -->[\s\S]*?<!-- end-finder -->/;
  if (!marker.test(template)) throw new Error('Missing finder placeholder.');
  return template.replace(marker, () => '<!-- finder-links -->' + finder + '<!-- end-finder -->')
    .replace('<!-- directory -->', toolLinks)
    .replace('<!-- picker -->', () => picker);
}

export function toolLinks() {
  return tools.map(({slug, name, icon, description, categories = '', aliases = ''}) =>
    `<a class="app tool" href="/${slug}" data-categories="${escape(categories)}" data-aliases="${escape(aliases)}">
      <svg class="app-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${escape(icon)}"/></svg>
      <span><strong>${escape(name)}</strong><small>${escape(description)}</small></span>
    </a>`).join('\n');
}

// Fills the tool names into the web server's routes and policies.
export function rules(text) {
  const names = list => list.map(tool => tool.slug).join('|');
  return text.replaceAll('@tools@', names(tools)).replaceAll('@shared@', names(tools.filter(tool => tool.shares)));
}

if (import.meta.main) {
  process.stdout.write(render(process.env.PUBLIC_APPS_JSON, process.env.APP_SWITCHER_URL));
}
