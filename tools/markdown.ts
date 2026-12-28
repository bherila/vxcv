import DOMPurify from 'dompurify';
import { Marked } from 'marked';
import hljs from 'highlight.js/lib/common';
import { byId, copyButton, status } from './lib/ui.ts';
import { openIn, receive } from './lib/transfer.ts';
import { sharing } from './share.ts';

const source = byId<HTMLTextAreaElement>('source');
const preview = byId('preview');
const parser = new Marked({renderer: {
  html() { return ''; },
  image() { return '[image]'; },
}});

async function diagram(block: HTMLElement, text: string) {
  // Only render source diagrams. Ignore per-document configuration and
  // keep even the sanitized output outside the active page DOM.
  if (/^\s*---|%%\s*\{/.test(text) || text.length > 50000) return;
  try {
    const {default: mermaid} = await import('mermaid');
    if (!block.isConnected) return;
    mermaid.initialize({startOnLoad: false, securityLevel: 'strict', theme: 'classic', output: {cssVariables: false}});
    const {svg} = await mermaid.render('d' + crypto.randomUUID(), text);
    const safe = DOMPurify.sanitize(svg, {
      USE_PROFILES: {svg: true, svgFilters: true},
      FORBID_TAGS: ['foreignObject', 'style', 'image', 'use', 'a'],
      FORBID_ATTR: ['href', 'xlink:href', 'style'],
    });
    const img = new Image();
    img.alt = 'Mermaid diagram';
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(safe);
    await img.decode();
    block.replaceWith(img);
  } catch {
    if (block.isConnected) status('A diagram could not be rendered. Its source is shown.', true);
  }
}

function render() {
  status();
  try {
    const html = parser.parse(source.value, {async: false});
    preview.replaceChildren(DOMPurify.sanitize(html, {
      ALLOWED_TAGS: ['p','blockquote','h1','h2','h3','h4','h5','h6','code','pre','a','ul','ol','li',
        'em','strong','br','hr','del','table','thead','tbody','tr','th','td','input'],
      ALLOWED_ATTR: ['href','title','class','type','checked','disabled','start'],
      ALLOW_DATA_ATTR: false, RETURN_DOM_FRAGMENT: true,
    }) ?? "");
    for (const link of preview.querySelectorAll('a')) {
      if (!/^https?:\/\//i.test(link.getAttribute('href') ?? '')) link.removeAttribute('href');
      link.rel = 'noreferrer noopener nofollow';
      link.target = '_blank';
    }
    for (const block of preview.querySelectorAll<HTMLElement>('pre > code')) {
      const language = block.className.match(/^language-([\w+-]+)$/)?.[1];
      if (language === 'mermaid') void diagram(block, block.textContent);
      else if (language && hljs.getLanguage(language) && block.textContent.length <= 50000) hljs.highlightElement(block);
    }
  } catch {
    preview.textContent = 'Unable to preview this document.';
  }
}
let pending: number;
source.oninput = () => {
  clearTimeout(pending);
  pending = window.setTimeout(render, 180);
};
copyButton('copy-source', source);
byId('print').onclick = () => window.print();
byId('download').onclick = () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([source.value], {type: 'text/markdown'}));
  link.download = 'document.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
};
function load(text: string) {
  source.value = text;
  render();
}
openIn(byId('copy-source'), ['tokens', 'diff', 'text', 'mask'], () => ({ text: source.value }));
receive(({ text = '' }) => load(text));
sharing('markdown', () => source.value, load);
