import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

// A piece of text as PDF.js reports it, placed on the displayed page in points.
type Run = {
  str: string; font: string; page: number; x: number; y: number; size: number; width: number;
  along: [number, number]; up: [number, number]; above: number; below: number; rtl: boolean;
};
type Matrix = [number, number, number, number, number, number];
type Part = { run: Run; from: number; to: number };
export type Word = {
  text: string;
  space: boolean; // follows a space or a line break
  start: boolean; // begins a paragraph, as far as the layout shows
  clause: boolean; // a number in front of a heading or clause
  broken: boolean; // joined from two lines at a hyphen
  page: number;
  parts: Part[];
};
type Line = { page: number; level: number; left: number; right: number; size: number; middle: number; upright: boolean; words: Word[] };
export type Reading = { words: Word[]; pages: { width: number; height: number }[]; blank: number[] };
export type Box = { page: number; left: number; top: number; right: number; bottom: number };

export class CompareError extends Error {}

const maxWords = 1_500_000;
// These scripts do not put spaces between words, so every character counts as one.
const unspaced = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}';
const pieces = new RegExp(`[${unspaced}]\\p{M}*|[^\\s${unspaced}]+`, 'gu');
const alone = new RegExp(`^[${unspaced}]`, 'u');
const numbered = /^(?:\(?(?:\d{1,3}(?:\.\d{1,3})+\.?|\d{1,3}[.)]|[a-z][.)]|[ivxl]+[.)]))$/i;

function linesOf(page: PDFPageProxy, index: number, content: Awaited<ReturnType<PDFPageProxy['getTextContent']>>) {
  const { transform, height, width } = page.getViewport({ scale: 1 });
  const [a, b, c, d, e, f] = transform as Matrix;
  const scale = Math.hypot(a, b);
  const lines: Line[] = [];
  let line: Line | undefined;
  let word: Word | undefined; // may continue in the next run
  let last: Run | undefined;
  let gap = true;
  for (const item of content.items) {
    if (!('str' in item)) continue;
    const m = item.transform as Matrix;
    const side: [number, number] = [a * m[0] + c * m[1], b * m[0] + d * m[1]];
    const rise: [number, number] = [a * m[2] + c * m[3], b * m[2] + d * m[3]];
    const [length, size] = [Math.hypot(...side), Math.hypot(...rise)];
    if (!length || !size) continue;
    const style = content.styles[item.fontName];
    const unit = ([x, y]: [number, number], by: number): [number, number] => [x / by, y / by];
    const down = style?.vertical;
    const up = down ? unit(side, length) : unit(rise, size);
    const run: Run = {
      str: item.str, font: style?.fontFamily ?? 'sans-serif', page: index, size,
      x: a * m[4] + c * m[5] + e, y: b * m[4] + d * m[5] + f,
      width: (down ? item.height : item.width) * scale,
      along: down ? unit(rise, -size) : unit(side, length), up,
      above: down ? .5 : .85, below: down ? .5 : .25, rtl: item.dir === 'rtl',
    };
    const level = -(run.x * up[0] + run.y * up[1]);
    const at = run.x * run.along[0] + run.y * run.along[1];
    if (item.str.trim()) {
      if (!line || Math.abs(level - line.level) > .4 * Math.max(size, line.size) || (last && last.along[0] * run.along[0] + last.along[1] * run.along[1] < .99)) {
        line = { page: index, level, left: at, right: at, size, middle: (run.y - up[1] * -.3 * size) / height, upright: run.along[0] > .99, words: [] };
        lines.push(line);
        word = undefined;
      }
      line.left = Math.min(line.left, at);
      line.right = Math.max(line.right, at + run.width);
      if (word && last && !gap) {
        // Without a space in between, only text that touches continues the word.
        const [from, to] = run.rtl ? [last, run] : [run, last];
        const distance = (from.x - to.x) * run.along[0] + (from.y - to.y) * run.along[1] - to.width;
        if (distance > .2 * size) word = undefined;
      }
      for (const match of item.str.matchAll(pieces)) {
        const part = { run, from: match.index, to: match.index + match[0].length };
        const spaced = match.index ? /\s/.test(item.str[match.index - 1]!) : gap || !word;
        if (word && !match.index && !gap && !alone.test(match[0]) && !alone.test(word.text)) {
          word.text += match[0];
          word.parts.push(part);
        } else {
          word = { text: match[0], space: spaced || !line.words.length, start: false, clause: false, broken: false, page: index, parts: [part] };
          line.words.push(word);
        }
      }
      last = run;
    }
    gap = item.str ? /\s$/.test(item.str) : gap;
    if (item.hasEOL) {
      gap = true;
      word = undefined;
    }
  }
  return { lines, width, height };
}

// Lines that come back at the top or bottom of most pages would interrupt the
// text. Keep the first of each, without its page numbers.
function repeated(lines: Line[], count: number) {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    if (!line.upright || (line.middle > .1 && line.middle < .9)) continue;
    const key = (line.middle < .5 ? 'top ' : 'top~bottom ') + line.words.map(word => word.text.replace(/\d+/g, '#')).join(' ');
    const group = groups.get(key);
    if (!group) groups.set(key, [line]);
    else if (group.at(-1)!.page !== line.page) group.push(line);
  }
  // A short file has too few pages to tell, so also look for plain page numbers.
  const drop = new Set(lines.filter(line => (line.middle < .1 || line.middle > .9) &&
    new RegExp(`^\\W*(?:page )?${line.page + 1}(?: ?(?:of|/) ?${count})?\\W*$`, 'i').test(phrase(line.words))));
  const keep: Line[] = [];
  for (const [, group] of [...groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    if (group.length < Math.max(2, Math.floor(count / 2)) || drop.has(group[0]!)) continue;
    // Other numbers that differ between pages, such as amounts, are text.
    const numbers = group.map(line => (phrase(line.words).match(/\d+/g) ?? []).map(Number));
    if (!numbers[0]!.every((first, i) => numbers.every(all => all[i] === first) || numbers.every((all, at) => all[i]! - group[at]!.page === first - group[0]!.page))) continue;
    for (const line of group) drop.add(line);
    const first = group[0]!;
    const steady = first.words.map((word, i) => group.every(line => line.words[i]!.text === word.text));
    // Next to a page number, the number of pages is not text either.
    const words = first.words.filter((word, i) => steady[i] && (steady.every(Boolean) || word.text.replace(/\D/g, '') !== String(count)));
    if (words.length) keep.push({ ...first, words });
  }
  return [...keep, ...lines.filter(line => !drop.has(line))];
}

// Whether the next line begins with a word that had room on this one.
function endsEarly(line: Line, next: Line, lines: Line[]) {
  const first = next.words[0]!;
  const { run, to } = first.parts[0]!;
  const room = Math.max(...lines.filter(other => Math.abs(other.left - line.left) < 6 * line.size).map(other => other.right)) - line.right;
  return room > run.width * to / run.str.length + .5 * line.size;
}

function assemble(lines: Line[]) {
  const steps = lines.map((line, i) => i && lines[i - 1]!.page === line.page ? line.level - lines[i - 1]!.level : 0);
  // The distance between lines of a paragraph. The gaps between short paragraphs can outnumber it.
  const gaps = steps.filter((step, i) => step > .9 * lines[i]!.size).sort((a, b) => a - b);
  const usual = gaps[gaps.length >> 2] ?? 0;
  const pages = new Map<number, Line[]>();
  for (const line of lines) pages.set(line.page, [...pages.get(line.page) ?? [], line]);
  const words: Word[] = [];
  for (const [i, line] of lines.entries()) {
    const before = lines[i - 1];
    const first = line.words[0]!;
    const ending = words.at(-1)?.text ?? '';
    first.start = !before || steps[i]! > 1.15 * usual || Math.abs(before.size - line.size) > .05 * line.size ||
      /[.;:!?][”"’')\]]*$/.test(ending) || endsEarly(before, line, pages.get(before.page)!);
    // A bare amount at the start of a line is not a clause number.
    first.clause = first.start && numbered.test(first.text) && !/^\d+\.\d\d$/.test(first.text) && /^[\p{Lu}“"‘'([]/u.test(line.words[1]?.text ?? '');
    const last = words.at(-1);
    if (last && !first.start && /\p{L}[-\u00ad\u2010]$/u.test(last.text) && /^\p{Ll}/u.test(first.text)) {
      last.text += first.text;
      last.broken = true;
      last.parts.push(...first.parts);
      line.words.shift();
    }
    for (const word of line.words) words.push(word);
  }
  return words;
}

export async function readWords(doc: PDFDocumentProxy, signal: AbortSignal, report: (page: number) => void): Promise<Reading> {
  const lines: Line[] = [];
  const pages: Reading['pages'] = [];
  const blank: number[] = [];
  let total = 0;
  for (let index = 0; index < doc.numPages; index++) {
    signal.throwIfAborted();
    report(index + 1);
    const page = await doc.getPage(index + 1);
    const found = linesOf(page, index, await page.getTextContent());
    signal.throwIfAborted();
    pages.push({ width: found.width, height: found.height });
    if (!found.lines.length) blank.push(index);
    for (const line of found.lines) {
      total += line.words.length;
      lines.push(line);
    }
    if (total > maxWords) throw new CompareError('These files have too much text to compare. Try shorter ones.');
  }
  return { words: assemble(repeated(lines, doc.numPages)), pages, blank };
}

export type Measure = (text: string, font: string) => number;
let context: CanvasRenderingContext2D | undefined;
const measureText: Measure = (text, font) => {
  context ??= document.createElement('canvas').getContext('2d')!;
  context.font = '100px ' + font;
  return context.measureText(text).width;
};

// PDF.js gives a width for each run, not for each word. Share it out by the
// widths of a similar font, and join neighbors on a line into one box.
export function boxes(words: Word[], measure: Measure = measureText) {
  const result: Box[] = [];
  let previous: Run | undefined;
  for (const { parts } of words) for (const { run, from, to } of parts) {
    const whole = measure(run.str, run.font) || 1;
    let [start, end] = [from, to].map(at => run.width * measure(run.str.slice(0, at), run.font) / whole) as [number, number];
    if (run.rtl) [start, end] = [run.width - end, run.width - start];
    const xs: number[] = [];
    const ys: number[] = [];
    for (const s of [start, end]) for (const t of [run.above, -run.below]) {
      xs.push(run.x + run.along[0] * s + run.up[0] * t * run.size);
      ys.push(run.y + run.along[1] * s + run.up[1] * t * run.size);
    }
    const box = { page: run.page, left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
    const last = result.at(-1);
    const level = (other: Run) => Math.abs((other.x - run.x) * run.up[0] + (other.y - run.y) * run.up[1]) < .4 * run.size;
    const near = last && box.left - last.right < 3 * run.size && last.left - box.right < 3 * run.size && box.top - last.bottom < 3 * run.size && last.top - box.bottom < 3 * run.size;
    if (last && previous?.page === run.page && level(previous) && near) {
      last.left = Math.min(last.left, box.left);
      last.top = Math.min(last.top, box.top);
      last.right = Math.max(last.right, box.right);
      last.bottom = Math.max(last.bottom, box.bottom);
    } else result.push(box);
    previous = run;
  }
  return result;
}

export const phrase = (words: Word[]) => words.map((word, i) => (i && word.space ? ' ' : '') + word.text).join('');
