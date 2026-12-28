export const flagChoices = ['i', 'm', 's', 'u'] as const;
export type Token = { from: number; to: number; kind: 'plain' | 'special' | 'bad'; group: number };

// Accept a pasted JavaScript literal such as /a+/gi. An unescaped slash inside
// means the text is a path or a plain pattern, so leave it alone.
export function parseLiteral(text: string) {
  const match = /^\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^\\/[\n])+)\/([dgimsu]*)$/.exec(text.trim());
  if (!match || new Set(match[2]).size !== match[2].length) return null;
  return { source: match[1], flags: flagChoices.filter(flag => match[2].includes(flag)).join('') };
}

// Split a pattern for highlighting. Each token belongs to its innermost
// capture group, or 0. Compiling the pattern is what decides validity.
export function tokenize(source: string) {
  const tokens: Token[] = [];
  const names: string[] = [];
  const open: number[] = [];
  const inner = () => open.findLast(group => group > 0) ?? 0;
  const syntax = new RegExp([
    // In legacy mode \p, \u and \k can be identity escapes. Never
    // swallow a capture in the literal text that follows them.
    /\\(?:k<[^<>()\\[\]]+>|[pP]\{[\w=]+\}|u\{[\da-f]+\}|x[\da-f]{2}|u[\da-f]{4}|c[a-z]|[^]?)/, // escape
    /\[(?:\\[^]|[^\]\\])*\]?/, // class
    /(?<open>\((?:\?(?:<[=!]|[=!:]|[ims]*(?:-[ims]*)?:|<(?<name>[^>=!][^>]*)>))?)/,
    /(?<close>\))/,
    /(?:[*+?]|\{\d+(?:,\d*)?\})\??/, // quantifier
    /[\^$|.]/,
    /(?<plain>[^\\[()*+?{^$|.]+|\{)/,
  ].map(part => part.source).join('|'), 'gi');
  for (const match of source.matchAll(syntax)) {
    const from = match.index;
    const to = from + match[0].length;
    const { open: opened, close, name, plain } = match.groups!;
    let group = inner();
    let kind: Token['kind'] = plain ? 'plain' : 'special';
    if (opened) {
      const captures = opened === '(' || name !== undefined;
      if (captures) names.push((name ?? '').replace(/\\u(?:\{([\da-f]+)\}|([\da-f]{4}))/gi, (raw, braced, hex) => {
        const code = parseInt(braced ?? hex, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : raw;
      }));
      open.push(captures ? names.length : 0);
      group = inner();
    } else if (close) {
      if (open.length) open.pop();
      else kind = 'bad';
    }
    tokens.push({ from, to, kind, group });
  }
  return { tokens, names };
}

// CSV headers must be unique, or the table cannot become JSON records later.
export function columnNames(names: string[]) {
  const used = new Set(names.filter(Boolean));
  const seen = new Set<string>();
  return names.map((name, index) => {
    const base = name || 'group_' + (index + 1);
    let label = base;
    for (let n = 2; seen.has(label) || (label !== name && used.has(label)); n++) label = base + '_' + n;
    seen.add(label);
    return label;
  });
}

export function patternError(source: string, flags: string) {
  try {
    new RegExp(source, flags);
    return '';
  } catch (error) {
    const reason = (error as Error).message.replace('Invalid regular expression: ', '');
    const prefix = '/' + source + '/' + flags + ': ';
    const text = reason.startsWith(prefix) ? reason.slice(prefix.length) : reason;
    return 'Check the pattern: ' + text[0].toLowerCase() + text.slice(1).replace(/\.$/, '') + '.';
  }
}

export type Run = { from: number; to: number; match: number; group: number };

// Flatten overlapping groups into runs, with the innermost group on top.
// Only the visible window is painted, so a match can be megabytes long.
export function paint(from: number, to: number, first: number, last: number,
  offsets: Uint32Array, groups: (match: number) => Int32Array | undefined) {
  const runs: Run[] = [];
  for (let match = first; match < last; match++) {
    const start = Math.max(from, offsets[match * 2]);
    const end = Math.min(to, offsets[match * 2 + 1]);
    if (end <= start) continue;
    const spans = groups(match);
    const layer = new Uint16Array(end - start);
    // A lookahead may capture text after the match. The clamp keeps it out.
    for (let i = 0; spans && i < spans.length; i += 2) {
      if (spans[i] >= 0) layer.fill(i / 2 + 1, Math.max(0, spans[i] - start), Math.max(0, spans[i + 1] - start));
    }
    for (let at = 0; at < layer.length;) {
      let next = at + 1;
      while (next < layer.length && layer[next] === layer[at]) next++;
      runs.push({ from: start + at, to: start + next, match, group: layer[at] });
      at = next;
    }
  }
  return runs;
}

// The first match that ends after a position.
export function firstMatch(offsets: Uint32Array, count: number, position: number) {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (offsets[middle * 2 + 1] <= position) low = middle + 1;
    else high = middle;
  }
  return low;
}
