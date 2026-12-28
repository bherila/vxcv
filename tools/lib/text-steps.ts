import Papa from 'papaparse';
import { patternError } from './regex.ts';

export type Step =
  { kind: 'trim' | 'collapse' | 'empty' | 'reverse' | 'upper' | 'lower' | 'capitalize' } |
  { kind: 'unique'; ignoreCase: boolean } |
  { kind: 'sort'; order: 'up' | 'down' } |
  { kind: 'replace'; find: string; replacement: string; matchCase: boolean; regex: boolean } |
  { kind: 'column'; separator: string; column: string } |
  { kind: 'affix'; before: string; after: string } |
  { kind: 'number'; after: string } |
  { kind: 'join' | 'split'; separator: string };
export type Effect = { note: string; skipped?: boolean };
export type Counts = { lines: number; words: number; characters: number };

export const maxLength = 200_000_000;
export class TooLong extends Error {}

type Tick = () => void;
type Outcome = { lines: string[]; note: string };

const count = (value: number, action: string) =>
  value ? value.toLocaleString() + (value === 1 ? ' line ' : ' lines ') + action : 'No change';
const skip = (reason: string): Effect => ({ note: 'Skipped. ' + reason, skipped: true });

function check(length: number) {
  if (length > maxLength) throw new TooLong();
}

const differing = (before: string[], after: string[]) =>
  after.reduce((total, line, index) => total + Number(line !== before[index]), 0);

function map(lines: string[], change: (line: string, index: number) => string, tick: Tick): Outcome {
  let length = 0;
  const result = lines.map((line, index) => {
    tick();
    const value = change(line, index);
    check(length += value.length + 1);
    return value;
  });
  return { lines: result, note: count(differing(lines, result), 'changed') };
}

function filter(lines: string[], keep: (line: string) => boolean, tick: Tick): Outcome {
  const result = lines.filter(line => {
    tick();
    return keep(line);
  });
  return { lines: result, note: count(lines.length - result.length, 'removed') };
}

// Some letters only match once both cases are folded, such as ß and SS.
const fold = (line: string) => line.toLowerCase().toUpperCase();

function unique(lines: string[], ignoreCase: boolean, tick: Tick) {
  const seen = new Set<string>();
  return filter(lines, line => {
    // An accent can be part of its letter or follow it. Both look the same.
    const key = (ignoreCase ? fold(line) : line).normalize();
    return seen.size < seen.add(key).size;
  }, tick);
}

function sort(lines: string[], order: 'up' | 'down', tick: Tick): Outcome {
  const { compare } = new Intl.Collator(undefined, { numeric: true });
  let compared = 0;
  const result = lines.toSorted((a, b) => {
    if (++compared % 1024 === 0) tick();
    return order === 'up' ? compare(a, b) : compare(b, a);
  });
  return { lines: result, note: count(differing(lines, result), 'moved') };
}

// A word starts at its first letter, after any opening punctuation or a hyphen.
// Georgian has capitals but never starts a word with one.
const wordStart = /(?!\p{Script=Georgian})\p{Ll}(?<=(?:^|\s)[^\p{L}\p{N}\s]*.|\p{L}\p{M}*\p{Pd}.)/gu;
function capitalize(letter: string) {
  const [first, ...rest] = letter.toUpperCase();
  return first + rest.join('').toLowerCase();
}

// Unicode mode treats an emoji as one character, but rejects some common patterns.
function compile(source: string, flags: string) {
  return new RegExp(source, flags + (patternError(source, flags + 'u') ? '' : 'u'));
}

function replace(lines: string[], step: Extract<Step, { kind: 'replace' }>, tick: Tick): Outcome | Effect {
  const { find, replacement, matchCase, regex } = step;
  if (!find) return skip('Enter text to find.');
  const flags = matchCase ? 'g' : 'gi';
  if (!regex) {
    if (matchCase) return map(lines, line => line.replaceAll(find, () => replacement), tick);
    const pattern = compile(find.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), flags);
    return map(lines, line => line.replace(pattern, () => replacement), tick);
  }
  const error = patternError(find, flags);
  if (error && patternError(find, flags + 'u')) return skip(error);
  const pattern = compile(find, flags);
  const value = replacement.replace(/\\([\\nt])/g, (_, escape) => escape === 'n' ? '\n' : escape === 't' ? '\t' : '\\');
  const result = map(lines, line => line.replace(pattern, value), tick);
  return value.includes('\n') ? { ...result, lines: result.lines.join('\n').split('\n') } : result;
}

function cell(line: string, separator: string, column: number) {
  let start = 0;
  for (; column > 1; column--) {
    const at = line.indexOf(separator, start);
    if (at < 0) return;
    start = at + separator.length;
  }
  const end = line.indexOf(separator, start);
  return line.slice(start, end < 0 ? undefined : end);
}

// Quoted cells can hold separators and line breaks. Returns nothing when the
// quotes do not add up, because a stray one could swallow the lines after it.
function quoted(text: string, separator: string, column: number, tick: Tick) {
  const cells: (string | undefined)[] = [];
  let failed = false;
  Papa.parse<string[]>(text, {
    delimiter: separator,
    newline: '\n',
    step({ data, errors }, parser) {
      tick();
      failed ||= errors.length > 0;
      if (failed) return parser.abort();
      cells.push(data[column - 1]);
    },
  });
  return failed ? undefined : cells;
}

function keepColumn(lines: string[], separator: string, value: string, tick: Tick): Outcome | Effect {
  const column = Number(value);
  if (!separator) return skip('Enter a separator.');
  if (!Number.isInteger(column) || column < 1) return skip('Enter a column number from 1 up.');
  const plain = (line: string) => cell(line, separator, column);
  const csv = [',', ';', '\t'].includes(separator) && lines.some(line => line.includes('"'));
  const cells = csv && quoted(lines.join('\n'), separator, column, tick) || lines.map(line => {
    tick();
    const row = csv && line.includes('"') && quoted(line, separator, column, tick);
    return row ? row[0] : plain(line);
  });
  if (cells.every(value => value === undefined)) return skip('No line has column ' + column + '.');
  const result = cells.map(value => (value ?? '').trim().replaceAll('\n', ' '));
  return { lines: result, note: count(differing(lines, result), 'changed') };
}

function join(lines: string[], separator: string): Outcome {
  if (lines.length < 2) return { lines, note: 'No change' };
  check(lines.reduce((total, line) => total + line.length + separator.length, 0));
  return { lines: [lines.join(separator)], note: count(lines.length, 'joined') };
}

function split(lines: string[], separator: string): Outcome | Effect {
  if (!separator) return skip('Enter a separator.');
  const result = lines.join('\n').replaceAll(separator, '\n').split('\n');
  return { lines: result, note: count(result.length - lines.length, 'added') };
}

function apply(lines: string[], step: Step, tick: Tick): Outcome | Effect {
  switch (step.kind) {
    case 'trim': return map(lines, line => line.trim(), tick);
    case 'collapse': return map(lines, line => line.replace(/\p{Zs}{2,}/gu, ' '), tick);
    case 'empty': return filter(lines, line => /\S/.test(line), tick);
    case 'unique': return unique(lines, step.ignoreCase, tick);
    case 'sort': return sort(lines, step.order, tick);
    case 'reverse': {
      const result = lines.toReversed();
      return { lines: result, note: count(differing(lines, result), 'moved') };
    }
    case 'upper': return map(lines, line => line.toUpperCase(), tick);
    case 'lower': return map(lines, line => line.toLowerCase(), tick);
    case 'capitalize': return map(lines, line => line.replace(wordStart, capitalize), tick);
    case 'replace': return replace(lines, step, tick);
    case 'column': return keepColumn(lines, step.separator, step.column, tick);
    case 'affix': return map(lines, line => step.before + line + step.after, tick);
    case 'number': return map(lines, (line, index) => index + 1 + step.after + line, tick);
    case 'join': return join(lines, step.separator);
    case 'split': return split(lines, step.separator);
  }
}

// The text uses \n for every line break. A final one ends the last line
// instead of starting an empty one, and stays in place.
export function run(text: string, steps: Step[], report: (step: number) => void = () => {}) {
  const ending = text.endsWith('\n') ? '\n' : '';
  let lines = text ? text.slice(0, text.length - ending.length).split('\n') : [];
  const effects = steps.map((step, index): Effect => {
    if (!lines.length) return { note: 'No change' };
    const tick = () => report(index);
    tick();
    const outcome = apply(lines, step, tick);
    if ('lines' in outcome) ({ lines } = outcome);
    return { note: outcome.note, ...('skipped' in outcome && { skipped: true }) };
  });
  return { text: lines.length ? lines.join('\n') + ending : '', effects };
}

const spaces = Uint8Array.from({ length: 65536 }, (_, code) => Number(/\s/.test(String.fromCharCode(code))));

export function measure(text: string): Counts {
  let lines = 0;
  let words = 0;
  let pairs = 0;
  let space = 1;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10) lines++;
    if (code >> 10 === 0x37 && text.charCodeAt(i - 1) >> 10 === 0x36) pairs++;
    if (space && !spaces[code]) words++;
    space = spaces[code];
  }
  return { lines: lines + Number(text !== '' && !text.endsWith('\n')), words, characters: text.length - pairs };
}
