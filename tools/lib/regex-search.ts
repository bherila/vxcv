import Papa from 'papaparse';

export const matchLimit = 5_000_000;
export const exportLimit = 256 * 1024 * 1024;
export class ExportTooLarge extends Error {}

// Overlapping captures can expand a small input into gigabytes. Bound the
// raw batch before formatting, then account for quoting and UTF-8 exactly.
class Output {
  parts: Blob[] = [];
  remaining: number;
  constructor(limit: number) { this.remaining = limit; }

  check(minimum: number) {
    if (minimum > this.remaining) throw new ExportTooLarge();
  }

  append(text: string) {
    this.check(text.length);
    const part = new Blob([text]);
    this.check(part.size);
    this.remaining -= part.size;
    this.parts.push(part);
  }
}

export type Edit = [from: number, to: number, insert: string];

// Edits use positions in the old text, in ascending order.
export function applyEdits(text: string, edits: Edit[]) {
  for (const [from, to, insert] of edits.toReversed()) text = text.slice(0, from) + insert + text.slice(to);
  return text;
}

// Stores two numbers per match. Groups are read again on demand: a sticky
// search from a match's start always finds that same match.
export class Search {
  offsets = new Uint32Array(1024);
  count = 0;
  capped = false;
  #finished = false;
  readonly groups: number;
  readonly #text: string;
  readonly #limit: number;
  readonly #find: RegExp;
  readonly #read: RegExp;
  readonly #locate: RegExp;

  constructor(text: string, source: string, flags: string, limit = matchLimit) {
    this.#text = text;
    this.#limit = limit;
    this.#find = new RegExp(source, flags + 'g');
    this.#read = new RegExp(source, flags + 'y');
    this.#locate = new RegExp(source, flags + 'dy');
    this.groups = new RegExp(source + '|', flags).exec('')!.length - 1;
  }

  get progress() {
    return this.#finished ? 1 : this.#find.lastIndex / this.#text.length;
  }

  // Yields often so the worker can answer other messages.
  *run() {
    const find = this.#find;
    for (let match; (match = find.exec(this.#text));) {
      if (this.count === this.#limit) {
        this.capped = true;
        return;
      }
      if (this.count * 2 === this.offsets.length) {
        const larger = new Uint32Array(this.offsets.length * 2);
        larger.set(this.offsets);
        this.offsets = larger;
      }
      const end = match.index + match[0].length;
      this.offsets[this.count * 2] = match.index;
      this.offsets[this.count * 2 + 1] = end;
      this.count++;
      if (!match[0]) find.lastIndex += find.unicode && this.#text.codePointAt(end)! > 0xffff ? 2 : 1;
      yield;
    }
    this.#finished = true;
  }

  #at(expression: RegExp, match: number) {
    expression.lastIndex = this.offsets[match * 2];
    return expression.exec(this.#text)!;
  }

  // Start and end of every group in a range of matches. -1 marks a group
  // that took no part in the match.
  spans(from: number, to: number) {
    const spans = new Int32Array((to - from) * this.groups * 2).fill(-1);
    for (let match = from, at = 0; match < to; match++) {
      const { indices } = this.#at(this.#locate, match);
      for (let group = 1; group <= this.groups; group++, at += 2) {
        const span = indices![group];
        if (span) spans.set(span, at);
      }
    }
    return spans;
  }

  *unique(group: number) {
    const seen = new Set<string>();
    const rows: number[] = [];
    for (let match = 0; match < this.count; match++) {
      const value = this.#at(this.#read, match)[group] ?? '';
      if (!seen.has(value)) {
        seen.add(value);
        rows.push(match);
      }
      yield;
    }
    return Uint32Array.from(rows);
  }

  // Export parts of a bounded size. A single giant string could exceed the engine's limit.
  *csv(delimiter: string, header: string[] | null, limit = exportLimit) {
    const output = new Output(limit);
    let rows: string[][] = [];
    let pending = 0;
    const add = (row: string[]) => {
      for (const value of row) pending += value.length + 1;
      output.check(pending);
      rows.push(row);
    };
    if (header) add(header);
    const flush = () => {
      output.append(Papa.unparse(rows, { delimiter, newline: '\n', quotes: this.groups < 2 }) + '\n');
      rows = [];
      pending = 0;
    };
    for (let match = 0; match < this.count; match++) {
      const [whole, ...groups] = this.#at(this.#read, match);
      add(this.groups ? groups.map(value => value ?? '') : [whole]);
      if (rows.length === 1000 || pending >= 1024 * 1024) flush();
      yield;
    }
    if (rows.length) flush();
    return output.parts;
  }

  *list(group: number, rows: Uint32Array | null, limit = exportLimit) {
    const output = new Output(limit);
    let lines = '';
    for (let i = 0; i < (rows?.length ?? this.count); i++) {
      const value = this.#at(this.#read, rows?.[i] ?? i)[group] ?? '';
      output.check(lines.length + value.length + 1);
      lines += oneLine(value) + '\n';
      if (lines.length > 65536) {
        output.append(lines);
        lines = '';
      }
      yield;
    }
    if (lines) output.append(lines);
    return output.parts;
  }
}

// The list promises one match per line.
export function oneLine(text: string) {
  return text.replace(/\n/g, '\\n');
}
