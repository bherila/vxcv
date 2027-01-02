import { diffArrays } from 'diff';

export type Kind = 'changed' | 'added' | 'removed' | 'moved' | 'renumbered';
type Span = [number, number]; // from, and up to but not including
export type Change = { kind: Kind; a: Span; b: Span };
export type Tokens = { text: string[]; start: boolean[]; clause: boolean[]; broken: boolean[] };
// `links` are matching places in both texts, in order, which keep two views level.
// `common` is the share of the shorter text that did not change.
export type Comparison = { changes: Change[]; links: Span[]; common: number };
type Match = { a: number; b: number; length: number };
type Hunk = { a: Span; b: Span };

const size = ([from, to]: Span) => to - from;

// Typography that looks the same should not count as a change.
const plain = (text: string) => text.normalize('NFC').replace(/[\ufb00-\ufb06]/g, letters => letters.normalize('NFKC'))
  .replace(/[‘’‛]/g, "'").replace(/[“”‟]/g, '"').replace(/[‐‑]/g, '-').replace(/\u00ad/g, '');

// The words of one text without its clause numbers. Those shift whenever a clause
// comes or goes, so they are compared separately, once their clauses are matched.
type Text = { words: string[]; broken: boolean[]; start: boolean[]; label: string[]; lead: number[]; at: number[]; total: number };
function unnumbered({ text, start, clause, broken }: Tokens): Text {
  const result: Text = { words: [], broken: [], start: [], label: [], lead: [], at: [], total: text.length };
  let label: string[] = [];
  for (const [i, word] of text.entries()) {
    if (clause[i]) {
      label.push(word);
      continue;
    }
    result.words.push(word);
    result.broken.push(broken[i]!);
    result.start.push(start[i]! || label.length > 0);
    result.label.push(label.join(' '));
    result.lead.push(label.length);
    result.at.push(i);
    label = [];
  }
  return result;
}

// Equal words get equal numbers. A word split over two lines takes the spelling
// that either text uses elsewhere.
function identify(texts: [Text, Text]) {
  const known = new Map<string, number>();
  const number = (text: string) => {
    let id = known.get(text);
    if (id === undefined) known.set(text, id = known.size);
    return id;
  };
  const ids = texts.map(({ words, broken }) => Int32Array.from(words, (word, i) => broken[i] ? -1 : number(plain(word)))) as [Int32Array, Int32Array];
  const whole = new Set(known.keys());
  for (const [side, { words, broken }] of texts.entries()) for (const [i, word] of words.entries()) if (broken[i]) {
    const split = plain(word);
    const joined = plain(word.replace(/(\p{L})[-‐](?=\p{Ll})/gu, '$1'));
    ids[side]![i] = number(whole.has(split) && !whole.has(joined) ? split : joined);
  }
  return ids;
}

// Phrases that occur exactly once in a range. `usable` leaves words out.
function phrases(ids: Int32Array, [from, to]: Span, n: number, usable?: Uint8Array) {
  const found = new Map<string, number>();
  let run = 0;
  for (let i = from; i < to; i++) {
    run = !usable || usable[i] === 1 ? run + 1 : 0;
    if (run < n) continue;
    const at = i - n + 1;
    const key = ids.subarray(at, i + 1).join();
    found.set(key, found.has(key) ? -1 : at);
  }
  return found;
}

// The longest list of pairs that rises on both sides. `pairs` already rise in a.
function rising(pairs: Span[]) {
  const ends: number[] = [];
  const before: number[] = [];
  for (const [at, [, b]] of pairs.entries()) {
    let low = 0;
    for (let high = ends.length; low < high;) {
      const middle = (low + high) >> 1;
      if (pairs[ends[middle]!]![1] < b) low = middle + 1;
      else high = middle;
    }
    before[at] = low ? ends[low - 1]! : -1;
    ends[low] = at;
  }
  const result: Span[] = [];
  for (let at = ends.at(-1) ?? -1; at >= 0; at = before[at]!) result.push(pairs[at]!);
  return result.reverse();
}

// An exact comparison of long texts takes too long. Line up the phrases that
// both use once, then compare what lies between them.
function align(a: Int32Array, b: Int32Array, inA: Span, inB: Span) {
  const matches: Match[] = [];
  const add = (x: number, y: number, length: number) => {
    const last = matches.at(-1);
    if (last && last.a + last.length === x && last.b + last.length === y) last.length += length;
    else if (length) matches.push({ a: x, b: y, length });
  };
  function between([a0, a1]: Span, [b0, b1]: Span, lengths: number[]) {
    let same = 0;
    while (a0 + same < a1 && b0 + same < b1 && a[a0 + same] === b[b0 + same]) same++;
    add(a0, b0, same);
    a0 += same;
    b0 += same;
    let tail = 0;
    while (a1 - tail > a0 && b1 - tail > b0 && a[a1 - tail - 1] === b[b1 - tail - 1]) tail++;
    a1 -= tail;
    b1 -= tail;
    if (a0 < a1 && b0 < b1) inside([a0, a1], [b0, b1], lengths);
    add(a1, b1, tail);
  }
  function inside(inA: Span, inB: Span, lengths: number[]) {
    const [n, ...shorter] = lengths;
    if (n && size(inA) + size(inB) > 100) {
      const others = phrases(b, inB, n);
      const pairs: Span[] = [];
      for (const [key, x] of phrases(a, inA, n)) {
        const y = others.get(key) ?? -1;
        if (x >= 0 && y >= 0) pairs.push([x, y]);
      }
      let [x, y] = [inA[0], inB[0]];
      const anchors = rising(pairs.sort((p, q) => p[0] - q[0]));
      if (!anchors.length) return inside(inA, inB, shorter);
      for (const [at, to] of anchors) for (let k = 0; k < n; k++) {
        if (at + k < x || to + k < y) continue;
        if (at + k > x || to + k > y) between([x, at + k], [y, to + k], shorter);
        add(at + k, to + k, 1);
        [x, y] = [at + k + 1, to + k + 1];
      }
      return between([x, inA[1]], [y, inB[1]], shorter);
    }
    let [x, y] = [inA[0], inB[0]];
    for (const { added, removed, count } of diffArrays([...a.subarray(...inA)], [...b.subarray(...inB)], { maxEditLength: 1500 }) ?? []) {
      if (!added && !removed) add(x, y, count);
      if (!added) x += count;
      if (!removed) y += count;
    }
  }
  between(inA, inB, [6, 3]);
  return matches;
}

export function compareWords(before: Tokens, after: Tokens): Comparison {
  const texts: [Text, Text] = [unnumbered(before), unnumbered(after)];
  const [left, right] = texts;
  const [a, b] = identify(texts);

  // What lies between the matches. A word or two in common does not separate two
  // edits within a paragraph.
  function hunks(matches: Match[], inA: Span, inB: Span, join: number) {
    const found: Hunk[] = [];
    let [x, y] = [inA[0], inB[0]];
    for (const match of [...matches, { a: inA[1], b: inB[1], length: 0 }]) {
      if (match.a > x || match.b > y) {
        const last = found.at(-1);
        if (last && x - last.a[1] <= join && !left.start.slice(last.a[1], x + 1).includes(true) && !right.start.slice(last.b[1], y + 1).includes(true)) {
          last.a[1] = match.a;
          last.b[1] = match.b;
        } else found.push({ a: [x, match.a], b: [y, match.b] });
      }
      [x, y] = [match.a + match.length, match.b + match.length];
    }
    return found;
  }

  const changes: Change[] = [];
  // Back to positions in the full text. Numbers join a change unless they are equal.
  function add(kind: Kind | undefined, inA: Span, inB: Span) {
    const numbered = kind === 'moved' || !size(inA) || !size(inB) || left.label[inA[0]] !== right.label[inB[0]];
    const [from, to] = ([[left, inA], [right, inB]] as const).map(([text, span]): Span => {
      const first = (text.at[span[0]] ?? text.total) - (numbered || !size(span) ? text.lead[span[0]] ?? 0 : 0);
      return [first, size(span) ? text.at[span[1] - 1]! + 1 : first];
    }) as [Span, Span];
    changes.push({ kind: kind ?? (!size(inA) ? 'added' : !size(inB) ? 'removed' : 'changed'), a: from, b: to });
  }
  function renumbered(matches: Match[]) {
    for (const match of matches) for (let k = 0; k < match.length; k++) {
      const [x, y] = [match.a + k, match.b + k];
      if (left.label[x] === right.label[y]) continue;
      const [p, q] = [left.at[x]!, right.at[y]!];
      changes.push({ kind: 'renumbered', a: [p - left.lead[x]!, p], b: [q - right.lead[y]!, q] });
    }
  }

  // Text that came or went can often be cut out at several places: "a b a" holds
  // both "a b" and "b a". Choose whole paragraphs where possible.
  function settle(matches: Match[]) {
    for (const [i, next] of matches.entries()) {
      const last = matches[i - 1];
      if (!last) continue;
      const [x, y] = [last.a + last.length, last.b + last.length];
      const inA = y === next.b;
      if (inA === (x === next.a)) continue;
      const [ids, { start }, from, to] = inA ? [a, left, x, next.a] as const : [b, right, y, next.b] as const;
      const score = (by: number) => Number(start[from + by] ?? true) + Number(start[to + by] ?? true);
      let best = 0;
      for (let by = -1; -by <= last.length && ids[from + by] === ids[to + by]; by--) if (score(by) > score(best)) best = by;
      for (let by = 1; by <= next.length && ids[from + by - 1] === ids[to + by - 1]; by++) if (score(by) > score(best)) best = by;
      last.length += best;
      next.a += best;
      next.b += best;
      next.length -= best;
    }
    return matches.filter(match => match.length);
  }

  const all: [Span, Span] = [[0, a.length], [0, b.length]];
  const matches = settle(align(a, b, ...all));
  renumbered(matches);

  // 1 is a word without a match, 2 is one that moved.
  const [freeA, freeB] = [new Uint8Array(a.length), new Uint8Array(b.length)];
  const parts = hunks(matches, ...all, 0);
  for (const hunk of parts) {
    freeA.fill(1, ...hunk.a);
    freeB.fill(1, ...hunk.b);
  }

  // Follow a shared phrase in one direction, past small edits.
  function follow(x: number, y: number, step: 1 | -1) {
    let matched = 0;
    let [endA, endB] = [x, y];
    const same = (x: number, y: number) => freeA[x] === 1 && freeB[y] === 1 && a[x] === b[y];
    const free = (flags: Uint8Array, from: number, count: number) => {
      for (let k = 0; k < count; k++) if (flags[from + k * step] !== 1) return false;
      return true;
    };
    for (;;) {
      if (same(x, y)) {
        [endA, endB] = [x += step, y += step];
        matched++;
        continue;
      }
      let skip: Span | undefined;
      for (let total = 1; total <= 12 && !skip; total++) for (let p = 0; p <= total && !skip; p++) {
        const q = total - p;
        if (free(freeA, x, p) && free(freeB, y, q) && [0, 1, 2].every(k => same(x + (p + k) * step, y + (q + k) * step))) skip = [p, q];
      }
      if (!skip) return { endA, endB, matched };
      x += skip[0] * step;
      y += skip[1] * step;
    }
  }

  const places = phrases(b, all[1], 6, freeB);
  for (const [key, x] of phrases(a, all[0], 6, freeA)) {
    const y = places.get(key) ?? -1;
    if (x < 0 || y < 0 || freeA[x] !== 1 || freeB[y] !== 1) continue;
    const ahead = follow(x, y, 1);
    const back = follow(x - 1, y - 1, -1);
    if (ahead.matched + back.matched < 8) continue;
    const moved: Hunk = { a: [back.endA + 1, ahead.endA], b: [back.endB + 1, ahead.endB] };
    freeA.fill(2, ...moved.a);
    freeB.fill(2, ...moved.b);
    add('moved', moved.a, moved.b);
    // An edit inside moved text is a change of its own.
    const inner = settle(align(a, b, moved.a, moved.b));
    renumbered(inner);
    for (const hunk of hunks(inner, moved.a, moved.b, 2)) add(undefined, hunk.a, hunk.b);
  }

  // What is left of a range without the text that moved.
  function rest([from, to]: Span, flags: Uint8Array) {
    const spans: Span[] = [];
    for (let i = from; i < to; i++) {
      if (flags[i] === 2) continue;
      if (spans.length && flags[i - 1] !== 2) spans.at(-1)![1] = i + 1;
      else spans.push([i, i + 1]);
    }
    return spans;
  }
  function split([from, to]: Span, at: (i: number) => unknown) {
    const spans: Span[] = [[from, to]];
    for (let i = from + 1; i < to; i++) if (at(i)) {
      spans.at(-1)![1] = i;
      spans.push([i, to]);
    }
    return spans;
  }
  const removed: [Span, number][] = [];
  const added: [number, Span][] = [];
  const within = (part: Span, whole: Span) => part[0] >= whole[0] && part[1] <= whole[1];
  for (const joined of hunks(matches, ...all, 2)) for (const hunk of
    freeA.subarray(...joined.a).includes(2) ? parts.filter(part => within(part.a, joined.a) && within(part.b, joined.b)) : [joined]) {
    const [one, two] = [rest(hunk.a, freeA), rest(hunk.b, freeB)];
    if (one.length === 1 && two.length === 1) {
      const [before, after] = [split(one[0]!, i => left.start[i]), split(two[0]!, i => right.start[i])];
      if (before.length === after.length) for (const [i, span] of before.entries()) add(undefined, span, after[i]!);
      else add(undefined, one[0]!, two[0]!);
    } else {
      // One entry for each numbered clause.
      for (const span of one) for (const part of split(span, i => left.lead[i])) removed.push([part, hunk.b[0]]);
      for (const span of two) for (const part of split(span, i => right.lead[i])) added.push([hunk.a[1], part]);
    }
  }
  // A whole line that is too short for the search above, such as a heading, can move too.
  const waiting = new Map<string, Span[]>();
  for (const [, span] of added) if (right.start[span[0]]) {
    const key = b.subarray(...span).join();
    waiting.set(key, [...waiting.get(key) ?? [], span]);
  }
  const paired = new Set<Span>();
  for (const [span, at] of removed) {
    const other = left.start[span[0]] && waiting.get(a.subarray(...span).join())?.shift();
    if (other) {
      paired.add(other);
      add('moved', span, other);
    } else add(undefined, span, [at, at]);
  }
  for (const [at, span] of added) if (!paired.has(span)) add(undefined, [at, at], span);

  const links: Span[] = [];
  let common = 0;
  for (const match of matches) {
    common += match.length;
    for (let k = 0; k < match.length; k += 40) links.push([left.at[match.a + k]!, right.at[match.b + k]!]);
    links.push([left.at[match.a + match.length - 1]!, right.at[match.b + match.length - 1]!]);
  }
  // Text that moved comes before the edits inside it.
  changes.sort((p, q) => p.b[0] - q.b[0] || p.a[0] - q.a[0] || size(q.b) - size(p.b));
  return { changes, links, common: common / Math.max(1, Math.min(a.length, b.length)) };
}
