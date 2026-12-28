import { detectors, findPhrases, fold, merge, suggestNames, type Match } from './private-details.ts';

// Masked or restored text, with the start and end of every replaced part.
export type Result = { text: string; spans: Uint32Array };
export type Masked = Result & {
  counts: Record<string, number>;
  absent: string[]; // phrases that are not in the text
  names: string[]; // suggestions
  held: number; // values that only this session can restore
};
export type Restored = Result & { count: number; unknown: string[]; bare: string[]; unused: string[] };

const kinds = [...Object.keys(detectors), 'NAME', 'LABEL'].join('|');
// A label as this page writes it, or as an AI tool may change it: other case,
// 【】, escaped brackets, bold or a possessive inside them, or no brackets.
const shape = String.raw`(?<open>\\?\[|[【［])?(?<lead>\s?(?:\*{1,3}|_{1,3}|${'`'})?)(?<core>(?<kind>${kinds})(?<gap>\s{0,3}|\\?_|-)(?<number>[1-9]\d{0,8}))` +
  String.raw`(?<tail>(?:['’]s)?(?:\*{1,3}|_{1,3}|${'`'})?\s?)(?<close>\\?\]|[】］])?`;
const pairs: Record<string, string> = { '[': ']', '\\[': '\\]', '【': '】', '［': '］' };

type Label = { name: string; core: string; start: number; end: number; bracketed: boolean; halfEscaped: boolean; upper: boolean };

function* labels(text: string): Generator<Label> {
  for (const match of text.matchAll(new RegExp(shape, 'giu'))) {
    const { open, close, lead, core, kind, gap, number } = match.groups!;
    const name = kind.toUpperCase() + ' ' + number;
    const upper = kind === kind.toUpperCase();
    const halfEscaped = open === '\\[' && close === ']';
    const base = { name, core, halfEscaped, upper };
    // [name_1] is more likely code than a label.
    if (open && close && (halfEscaped || pairs[open] === close) && (upper || /\s/.test(gap))) {
      yield { ...base, bracketed: true, start: match.index, end: match.index + match[0].length };
      continue;
    }
    const start = match.index + (open?.length ?? 0) + lead.length;
    const end = start + core.length;
    if (gap === '' || gap === '\n' || /\s{2}/.test(gap) || /[\p{L}\p{N}]_?$/u.test(text.slice(Math.max(0, start - 2), start))) continue;
    if (/^(?:_?[\p{L}\p{N}]|[-.,:/]\d)/u.test(text.slice(end, end + 2))) continue;
    yield { ...base, bracketed: false, start, end };
  }
}

function replace(text: string, parts: Iterable<{ start: number; end: number; value: string; before?: string; after?: string }>): Result {
  const pieces: string[] = [];
  const spans: number[] = [];
  let last = 0;
  let length = 0;
  const push = (piece: string) => {
    pieces.push(piece);
    length += piece.length;
  };
  for (const { start, end, value, before = '', after = '' } of parts) {
    push(text.slice(last, start) + before);
    spans.push(length, length + value.length);
    push(value);
    push(after);
    last = end;
  }
  push(text.slice(last));
  return { text: pieces.join(''), spans: Uint32Array.from(spans) };
}

// The spelling used most, and on one line if possible. "Ada" wins a tie with
// "ADA" and "ada", and otherwise the first one does.
function usual(spellings: Map<string, number>) {
  const score = ([text, count]: [string, number]) =>
    (/[\r\n]/.test(text) ? 0 : 1e9) + count + (/\p{Lu}/u.test(text) && /\p{Ll}/u.test(text) ? .5 : 0);
  return [...spellings].reduce((best, next) => score(next) > score(best) ? next : best)[0];
}

// Remembers which label stands for which value. Nothing is ever changed or
// removed, so a reply to an earlier version of the text can still be restored.
export class Session {
  #names = new Map<string, string>(); // kind and folded value → name of the label
  #values = new Map<string, string>(); // name of the label → original
  #next: Record<string, number> = {};
  #current = new Set<string>(); // labels in the latest masked text
  #bare = new Set<string>(); // "NAME 1" without brackets in the visitor's own text
  #slashed = new Set<string>(); // labels that follow a backslash of the visitor's own

  mask(text: string, off: string[], phrases: string[]): Masked {
    const counts: Record<string, number> = {};
    let found: Match[] = [];
    for (const [kind, detect] of Object.entries(detectors)) {
      const matches = merge(detect(text), text);
      counts[kind] = matches.length;
      if (!off.includes(kind)) found = found.concat(matches);
    }
    // Labels the text already had become values too, so they come back as they were.
    for (const { start, end, bracketed } of labels(text)) {
      if (bracketed) found.push({ kind: 'LABEL', start, end, key: text.slice(start, end) });
    }
    const named = findPhrases(text, phrases);
    const present = new Set(named.map(({ key }) => key));
    const matches = merge(found.concat(named), text);
    for (const kind of Object.keys(detectors)) if (!off.includes(kind)) counts[kind] = 0;
    counts.NAME = counts.LABEL = 0;

    const id = ({ kind, key }: Match) => kind + ' ' + key;
    const spellings = new Map<string, Map<string, number>>();
    for (const match of matches) {
      counts[match.kind]++;
      if (this.#names.has(id(match))) continue;
      const value = text.slice(match.start, match.end);
      const seen = spellings.get(id(match)) ?? new Map<string, number>();
      seen.set(value, (seen.get(value) ?? 0) + 1);
      spellings.set(id(match), seen);
    }
    this.#current.clear();
    const parts = matches.map(match => {
      let name = this.#names.get(id(match));
      if (!name) {
        name = match.kind + ' ' + (this.#next[match.kind] = (this.#next[match.kind] ?? 0) + 1);
        this.#names.set(id(match), name);
        this.#values.set(name, usual(spellings.get(id(match))!));
      }
      this.#current.add(name);
      if (text[match.start - 1] === '\\') this.#slashed.add(name);
      return { start: match.start, end: match.end, value: '[' + name + ']' };
    });
    const result = replace(text, parts);
    for (const { name, bracketed } of labels(result.text)) if (!bracketed) this.#bare.add(name);
    return {
      ...result,
      counts,
      absent: phrases.filter(phrase => !present.has(fold(phrase))),
      names: suggestNames(text, matches, phrases),
      held: this.#values.size,
    };
  }

  restore(text: string): Restored {
    const used = new Set<string>();
    const unknown = new Set<string>();
    const bare = new Set<string>();
    const parts = [];
    for (const { name, core, start, end, bracketed, halfEscaped, upper } of labels(text)) {
      const value = this.#values.get(name);
      if (value === undefined) {
        if (bracketed) unknown.add(text.slice(start, end));
        continue;
      }
      const own = this.#bare.has(name);
      if (!bracketed && (own || !upper)) {
        if (upper || !own) bare.add(core);
        continue;
      }
      used.add(name);
      if (!bracketed) {
        parts.push({ start, end, value });
        continue;
      }
      const inner = text.slice(start, end);
      const open = halfEscaped || inner.startsWith('\\') ? 2 : 1;
      const close = inner.endsWith('\\]') ? 2 : 1;
      const at = inner.indexOf(core);
      parts.push({
        // Some Markdown writers escape only the first bracket.
        start: halfEscaped && this.#slashed.has(name) ? start + 1 : start,
        end,
        value,
        before: inner.slice(open, at).trimStart(),
        after: inner.slice(at + core.length, -close).trimEnd(),
      });
    }
    for (const [label] of text.matchAll(/\[[A-Z]{2,20} [1-9]\d{0,8}\]/g)) {
      if (!this.#values.has(label.slice(1, -1))) unknown.add(label);
    }
    return {
      ...replace(text, parts),
      count: parts.length,
      unknown: [...unknown],
      bare: [...bare],
      unused: [...this.#current].filter(name => !used.has(name)).map(name => '[' + name + ']'),
    };
  }
}
