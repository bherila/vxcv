import './color.css';
import { byId, status } from './lib/ui.ts';
import { receive } from './lib/transfer.ts';
import { presets } from './color/presets.ts';
import { channels, contrast, hex, hsl, palette } from './color/math.ts';

type Scheme = keyof typeof presets;
type Mode = 'light' | 'dark';
type Role = keyof typeof presets.ocean.light;
const modes: Mode[] = ['light','dark'];
const select = (key: string) => byId<HTMLSelectElement>(key);
const input = (key: string) => byId<HTMLInputElement>(key);
const value = input('value');
const picker = input('picker');
const mode = () => select('mode').value as Mode;
const role = () => select('role').value as Role;
let scheme: Scheme = 'ocean';
const edits = structuredClone(presets);
const names: Record<Role,string> = {
  bar:'Top bar', 'bar-line':'Top border', side:'Sidebar', 'side-line':'Side border', selected:'Selected row',
  tint:'Badge', 'tint-fg':'Badge text', heading:'Heading', title:'Title', count:'Count', 'count-fg':'Count text',
};
const roles = Object.keys(names) as Role[];
const pairs: Partial<Record<Role, Role>> = { title:'bar',bar:'title',count:'count-fg','count-fg':'count','tint-fg':'tint',tint:'tint-fg' };
const canvas = document.createElement('canvas');
canvas.width = canvas.height = 1;
const paint = canvas.getContext('2d',{willReadFrequently:true})!;

function parse(color: string) {
  if (!/^(?:#(?:[\da-f]{3}|[\da-f]{6})|(?:rgb|hsl)\([\d%,.\s+-]+\))$/i.test(color) || !CSS.supports('color',color)) return;
  paint.fillStyle = color;
  paint.fillRect(0,0,1,1);
  return hex(Array.from(paint.getImageData(0,0,1,1).data.slice(0,3)));
}
const title = (key: string) => key[0].toUpperCase()+key.slice(1);
function button(label: string, click: () => void, color?: string) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  if (color) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.style.background = color;
    el.prepend(chip);
  }
  el.addEventListener('click',click);
  return el;
}
async function copy(text:string) {
  try {
    await navigator.clipboard.writeText(text);
    status('Copied.');
  } catch { status('Clipboard access unavailable. Select and copy the value instead.',true); }
}

const previews = modes.map(appearance => {
  const fig = document.createElement('figure');
  const caption = document.createElement('figcaption');
  const panel = document.createElement('div');
  panel.className = 'mock';
  panel.style.setProperty('--ink',appearance === 'dark' ? '#f5f5f5' : '#1a1a1a');
  panel.style.setProperty('--card',appearance === 'dark' ? '#171717' : '#ffffff');
  panel.innerHTML = '<div class="bar">Studio / Projects</div><div class="columns"><div class="rail"><div>Inbox <b>3</b></div><div>Drafts</div><div>Archive</div></div><div class="body"><strong>Design review</strong><span>In progress</span><div>Updated today</div></div></div>';
  fig.append(caption,panel);
  byId('previews').append(fig);
  return {panel,caption,appearance};
});
const buttons = (Object.keys(presets) as Scheme[]).map(key => {
  const b = button(title(key),()=>{ scheme=key; render(); },presets[key].light.heading);
  byId('presets').append(b);
  return {key,b};
});
function choose(key:Role) {
  select('role').value=key;
  select('other').value=pairs[key] ?? 'card';
  render();
}
const swatches = roles.map(key => {
  for (const id of ['role','other']) select(id).add(new Option(names[key],key));
  const b = button(names[key],()=>choose(key),'white');
  byId('swatches').append(b);
  return {key,b};
});
select('other').add(new Option('Card background','card'));
const formats = ['HEX','RGB','HSL'].map(format => {
  const b = button('',()=>void copy(b.textContent!));
  b.title = 'Copy ' + format;
  byId('formats').append(b);
  return b;
});
function render() {
  const tokens = edits[scheme][mode()];
  const active = parse(tokens[role()])!;
  const card = mode() === 'light' ? '#ffffff' : '#171717';
  const against = select('other').value;
  const bg = against === 'card' ? card : parse(tokens[against as Role])!;
  const ratio = contrast(active,bg);
  status();
  for (const {key,b} of buttons) b.ariaPressed = String(key===scheme);
  for (const {key,b} of swatches) {
    b.ariaPressed = String(key===role());
    b.querySelector('span')!.style.background = tokens[key];
  }
  for (const {panel,caption,appearance} of previews) {
    const group = edits[scheme][appearance];
    for (const key of roles) panel.style.setProperty('--'+key, group[key]);
    const score = contrast(parse(group.title)!,parse(group.bar)!);
    caption.textContent = title(scheme)+' · '+title(appearance)+' · Title '+score.toFixed(2)+':1';
  }
  picker.value = value.value = active;
  value.removeAttribute('aria-invalid');
  formats[0].textContent = active;
  formats[1].textContent = 'rgb('+channels(active).join(' ')+')';
  formats[2].textContent = hsl(active);
  byId('sample').style.background = bg;
  byId('sample').style.color = active;
  byId('ratio').textContent = ratio.toFixed(2)+':1 · '+(ratio>=4.5 ? 'AA for regular and large text' :
    ratio>=3 ? 'AA for large text only' : 'Below AA for text');
}

function apply(color:string) {
  const parsed = parse(color.trim());
  if (!parsed) {
    value.setAttribute('aria-invalid','true');
    value.focus();
    return status('Enter a color such as #4C49CC, rgb(76 73 204) or hsl(241 56% 54%).',true);
  }
  edits[scheme][mode()][role()] = parsed;
  render();
}
select('role').onchange = () => choose(role());
select('other').onchange = select('mode').onchange = render;
picker.oninput = () => apply(picker.value);
byId('reset').onclick = () => { edits[scheme]=structuredClone(presets[scheme]); render(); };
byId('apply').onclick = () => apply(value.value);
value.onkeydown = e => { if (e.key==='Enter') apply(value.value); };
byId('css').onclick = () => void copy(modes.map(appearance => {
  const selector = '[data-accent="'+scheme+'"]';
  const prefix = appearance === 'light' ? selector : '.dark'+selector+', .dark '+selector;
  return prefix+' {\n'+roles.map(key=>'  --ui-'+key+': '+edits[scheme][appearance][key]+';').join('\n')+'\n}';
}).join('\n\n'));
choose('title');

const pixels = byId<HTMLCanvasElement>('pixels');
const ctx = pixels.getContext('2d',{willReadFrequently:true})!;
let x=0, y=0, version=0;
function sample(commit = false) {
  const [r,g,b,a] = ctx.getImageData(x,y,1,1).data;
  const color = hex([r,g,b]);
  byId('pixel').textContent = (x+1)+', '+(y+1)+' · '+(a===255 ? color : 'Transparent pixel');
  if (commit && a===255) apply(color);
}
function clearImage() {
  version++;
  pixels.hidden=true;
  pixels.width=pixels.height=0;
  byId('pixel').textContent='';
  byId('palette').replaceChildren();
  input('photo').value='';
}
async function load(file?:File) {
  clearImage();
  if (!file) return;
  const turn=version;
  byId<HTMLDetailsElement>('extract').open=true;
  if (file.size>40_000_000) return status('Choose an image under 40 MB.',true);
  try {
    const source = await createImageBitmap(file);
    try {
      if (turn!==version) return;
      if (source.width*source.height>24000000 || Math.max(source.width,source.height)>16384) throw new Error();
      pixels.width=source.width;
      pixels.height=source.height;
      ctx.drawImage(source,0,0);
    } finally { source.close(); }
    const colors = palette(ctx.getImageData(0,0,pixels.width,pixels.height).data);
    byId('palette').replaceChildren(...colors.map(color=>button(color,()=>apply(color),color)));
    pixels.hidden=false;
    x=y=0;
    status();
    sample();
  } catch {
    if (version===turn) status('Choose a supported image up to 24 megapixels and 16,384 pixels per side.',true);
  }
}
input('photo').onchange = () => void load(input('photo').files?.[0]);
byId('clear').onclick = clearImage;
pixels.onclick = e => {
  x=Math.min(pixels.width-1,Math.floor(e.offsetX*pixels.width/pixels.clientWidth));
  y=Math.min(pixels.height-1,Math.floor(e.offsetY*pixels.height/pixels.clientHeight));
  sample(true);
};
pixels.onkeydown = e => {
  if (e.key==='Enter') return sample(true);
  if (!['ArrowUp','ArrowDown','ArrowRight','ArrowLeft'].includes(e.key)) return;
  e.preventDefault();
  const step = e.shiftKey ? 10 : 1;
  x=Math.min(pixels.width-1,Math.max(0,x+step*(Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'))));
  y=Math.min(pixels.height-1,Math.max(0,y+step*(Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp'))));
  sample();
};
receive(({files})=>void load(files?.[0]));
