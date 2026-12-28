// Finds private details by their shape. Input can be hostile, so every search
// here is linear: bounded repeats, or a walk outward from a rare character.

export type Match = { kind: string; start: number; end: number; key: string };

const wordless = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}`;
// Letters of scripts that put spaces between words.
const spaced = String.raw`[[\p{L}\p{M}\p{N}]--[${wordless}]]`;
const isSpaced = new RegExp(spaced, 'v');
const isWordless = new RegExp(`[${wordless}]`, 'v');

// Two spellings of one value fold to the same key.
export const fold = (text: string) => text.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC')
  .replace(/['’ʼ‘`´]/g, "'").replace(/[‐‑–]/g, '-').replace(/\s+/g, ' ');
const compact = (text: string) => text.replace(/[^\p{L}\p{N}+]/gu, '').toUpperCase();

function matches(kind: string, text: string, pattern: RegExp, keyOf: (value: string) => string | false) {
  const found: Match[] = [];
  for (const match of text.matchAll(pattern)) {
    const value = match[1] ?? match[0];
    const end = match.index + match[0].length;
    const key = keyOf(value);
    if (key) found.push({ kind, start: end - value.length, end, key });
  }
  return found;
}

function emails(text: string) {
  const found: Match[] = [];
  const outside = { local: /[^\p{L}\p{M}\p{N}._%+'’-]/u, domain: /[^\p{L}\p{M}\p{N}.-]/u };
  // "邮箱是ada@example.com请" holds an address between words of a script without spaces.
  const belongs = (character: string, class_: RegExp, wide: boolean) =>
    character !== '' && !class_.test(character) && (wide || !isWordless.test(character));
  let floor = 0;
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    let start = at;
    let end = at + 1;
    const wideLocal = isWordless.test(text.charAt(at - 1));
    while (start > floor && belongs(text[start - 1], outside.local, wideLocal)) start--;
    const wideDomain = isWordless.test(text.charAt(at + 1));
    while (belongs(text.charAt(end), outside.domain, wideDomain)) end++;
    floor = at + 1;
    while (start < at && /[.'’_+-]/.test(text[start])) start++;
    while (end > at && /[.-]/.test(text[end - 1])) end--;
    const domain = text.slice(at + 1, end);
    if (start === at || domain.length > 255 || !/^[^.-][^.]*(?:\.[^.]+)*\.[^.\d][^.]+$/.test(domain)) continue;
    floor = end;
    found.push({ kind: 'EMAIL', start, end, key: fold(text.slice(start, end)) });
  }
  return found;
}

function links(text: string) {
  const found: Match[] = [];
  const stop = /[\s<>"`|\\，。、；：！？「」『』（）]/gu;
  const opening = /:\/\/|(?<![\p{L}\p{N}.@/-])www\.(?=[\p{L}\p{N}])/giu;
  for (let match; (match = opening.exec(text));) {
    let start = match.index;
    if (match[0] === '://') {
      while (start && /[a-z\d+.-]/i.test(text[start - 1])) start--;
      while (start < match.index && !/[a-z]/i.test(text[start])) start++;
      if (start === match.index) continue;
    }
    const from = stop.lastIndex = opening.lastIndex;
    let end = stop.exec(text)?.index ?? text.length;
    // Leave out punctuation that belongs to the sentence around the link.
    const link = text.slice(from, end);
    const extra = { ')': link.split(')').length - link.split('(').length, ']': link.split(']').length - link.split('[').length };
    for (; end > from; end--) {
      const last = text[end - 1];
      if (last === ')' || last === ']') {
        if (extra[last]-- <= 0) break;
      } else if (!".,;:!?'’*_~…}".includes(last)) break;
    }
    if (end === from) continue;
    opening.lastIndex = end;
    found.push({ kind: 'LINK', start, end, key: text.slice(start, end) });
  }
  return found;
}

function luhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const digit = Number(digits[digits.length - 1 - i]) * (i % 2 + 1);
    sum += digit > 9 ? digit - 9 : digit;
  }
  return sum % 10 === 0;
}

// Prefixes and lengths of the major card brands. One random number in ten passes Luhn alone.
const brands = /^(?:4(?:\d{12}|\d{15}|\d{18})|5[0-8]\d{14}|2[2-7]\d{14}|3[47]\d{13}|3[0689]\d{12}|35\d{14}|6\d{15,18})$/;

function cards(text: string) {
  const found: Match[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  for (const { 0: group, index } of text.matchAll(/\d+/g)) {
    starts.push(index);
    ends.push(index + group.length);
  }
  for (let first = 0; first < starts.length; first++) {
    const start = starts[first];
    if (/\d\.$/.test(text.slice(Math.max(0, start - 2), start))) continue; // a fraction
    let digits = '';
    let last = first;
    let best = -1;
    for (; last < starts.length; last++) {
      const from = starts[last];
      const to = ends[last];
      if (last > first) {
        const gap = text.slice(ends[last - 1], from);
        if (!/^[ \u00a0‐‑–-]$/.test(gap) && !(gap === '.' && ends[last - 1] - starts[last - 1] === 4)) break;
      }
      if (digits.length + to - from > 19) break;
      digits += text.slice(from, to);
      if (brands.test(digits) && luhn(digits)) best = last;
    }
    if (best < 0) continue;
    const end = ends[best];
    found.push({ kind: 'CARD', start, end, key: compact(text.slice(start, end)) });
    first = best;
  }
  return found;
}

function iban(value: string) {
  // Words after the number can look like more groups of it.
  for (let end = value.length; end > 0; end = value.slice(0, end).search(/\s\S*$/)) {
    const code = compact(value.slice(0, end));
    if (code.length < 15) return;
    let rest = 0;
    for (const character of code.slice(4) + code.slice(0, 4)) {
      const digit = parseInt(character, 36);
      rest = (rest * (digit > 9 ? 100 : 10) + digit) % 97;
    }
    if (rest === 1) return { end, code };
  }
}

function ibans(text: string) {
  const found: Match[] = [];
  const shape = /(?<![\p{Script=Latin}\d])[a-z]{2}\d{2}(?:[ \u00a0]?[a-z\d]{4}){2,7}(?:[ \u00a0]?[a-z\d]{1,3})?(?![\p{Script=Latin}\d])/giu;
  for (const match of text.matchAll(shape)) {
    const valid = iban(match[0]);
    if (valid) found.push({ kind: 'IBAN', start: match.index, end: match.index + valid.end, key: valid.code });
  }
  return found;
}

function ips(text: string) {
  const octet = String.raw`(?:25[0-5]|2[0-4]\d|[01]?\d?\d)`;
  const v4 = new RegExp(String.raw`(?<![\p{Script=Latin}\d]|\d\.)${octet}(?:\.${octet}){3}(?!\d|\.\d)`, 'gu');
  // A word before a colon, as in "addr:2001:db8::1", is not part of the address.
  const v6 = /(?:(?<![\p{Script=Latin}\d:.])|(?<=[g-z][a-z]{0,20}:))[\da-f:.]{3,46}(?![\p{Script=Latin}\d:])/giu;
  const found = matches('IP', text, v4, fold);
  for (const match of text.matchAll(v6)) {
    const value = match[0].replace(/\.+$|(?<!:):$/, '');
    if (!/\d/.test(value) || !/::|(?:.*?:){6}/.test(value)) continue;
    try {
      const key = new URL('http://[' + value + ']').hostname;
      found.push({ kind: 'IP', start: match.index, end: match.index + value.length, key });
    } catch { /* A time or another list of numbers. */ }
  }
  return found;
}

const cue = (words: string) => `(?<!\\p{L})(?:${words})(?:[ \\t:=#"'_.-]|number|no|is|me|at|on|her|him|us){0,8}`;
const dateLike = /^(?:(?:19|20)\d\d([-./ ])\d{1,2}\1\d{1,2}|\d{1,2}([-./ ])\d{1,2}\2(?:19|20)\d\d)(?!\d)/;

function socialSecurity(text: string) {
  const digits = '(?!000|666)\\d{3}SEP(?!00)\\d{2}SEP(?!0000)\\d{4}(?!\\d|[-‐‑–]\\d)';
  return [
    ...matches('SSN', text, new RegExp('(?<![\\p{Script=Latin}\\d]|\\d[-./]|\\p{Lu}-)' + digits.replaceAll('SEP', '[-‐‑–]'), 'gu'), compact),
    ...matches('SSN', text, new RegExp(cue('ssn|social security|itin') + '(' + digits.replaceAll('SEP', '[-‐‑– ]?') + ')', 'giu'), compact),
  ];
}

function phones(text: string) {
  const step = String.raw`(?:[ \u00a0.\/‐‑–\-]|\)?[ \u00a0]?\(|\)[ \u00a0\-]?)?`;
  const area = String.raw`(?:\((?=\d{2,5}\)))?`;
  const key = (value: string) => !dateLike.test(value) && compact(value);
  const found = [
    // (555) 014-2290, 555.014.2290, 1-555-014-2290
    ...matches('PHONE', text, /(?<![\p{Script=Latin}\d#]|\d[-./]|\p{Lu}-)(?:1[ \u00a0.‐‑–-]?)?(?:\(\d{3}\)[ \u00a0-]?|\d{3}[ \u00a0./‐‑–-])\d{3}[ \u00a0.‐‑–-]?\d{4}(?!\d|[-.]\d)/gu, key),
    // 020 7946 0958, 01 23 45 67 89
    ...matches('PHONE', text, new RegExp(String.raw`(?<![\p{Script=Latin}\d#+]|\d[\-.\/)]|\p{Lu}-)${area}0[1-9](?:${step}\d){7,9}(?!\d|[:.\-]\d)`, 'gu'),
      value => /\d[^\d]+\d/.test(value) && key(value)),
    // Plain digits could be anything, unless the text says they are a phone number.
    ...matches('PHONE', text, new RegExp(cue(String.raw`(?:tele|cell)?phone|tel|mobile|cell|fax|call|whatsapp|sms`) +
      `(${area}` + String.raw`\d(?:${step}\d){6,14})(?!\d)`, 'giu'), key),
  ];
  // +1 555 014 2290, +44 (0)20 7946 0958, 0033 1 23 45 67 89
  const international = new RegExp(String.raw`(?<![\p{Script=Latin}\d+])(?:\+1${step}\(?\d{3}${step}\d{3}${step}\d{4}(?!\d)|(?:\+\(?|00(?=[1-9]))\d(?:${step}\d){6,14})`, 'gu');
  for (const match of text.matchAll(international)) {
    // A date or a time after the number is not part of it.
    const after = text.slice(match.index, match.index + match[0].length + 10);
    const date = after.search(/ (?:\d\d?:\d|(?:19|20)\d\d[-./]\d|\d\d?[-./]\d\d?[-./](?:19|20)\d\d)/);
    let value = date < 0 ? match[0] : match[0].slice(0, date);
    // Cut a longer number between groups, never inside one.
    if (/^\d/.test(after.slice(value.length))) value = value.slice(0, Math.max(0, value.search(/[ \u00a0/‐‑–-][^ \u00a0/‐‑–-]*$/)));
    const digits = compact(value);
    if (digits.length < 8 || value.startsWith('00') && value === digits) continue;
    found.push({ kind: 'PHONE', start: match.index, end: match.index + value.length, key: digits });
  }
  // A number found once is private everywhere, also as plain digits.
  const known = new Map(found.flatMap(({ key }) => [key, key.replace(/^\+?1(?=\d{10}$)|^\+/, '')].map(digits => [digits, key])));
  return known.size ? found.concat(matches('PHONE', text, /(?<![\p{Script=Latin}\d])\d{7,15}(?!\d)/gu, value => known.get(value) ?? false)) : found;
}

// The order settles equal matches: the more specific kind comes first.
export const detectors: Record<string, (text: string) => Match[]> = {
  CARD: cards, SSN: socialSecurity, IBAN: ibans, LINK: links, EMAIL: emails, IP: ips, PHONE: phones,
};

// Overlapping matches become one, so no part of either stays readable.
export function merge(found: Match[], text: string) {
  const merged: Match[] = [];
  for (const match of found.sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = merged.at(-1);
    if (!last || match.start >= last.end) merged.push({ ...match });
    else if (match.end > last.end) {
      if (match.end - match.start > last.end - last.start) last.kind = match.kind;
      last.end = match.end;
      last.key = '\n' + fold(text.slice(last.start, last.end));
    }
  }
  return merged;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

function phrasePattern(phrase: string) {
  let pattern = '';
  for (const character of phrase) {
    if (/['’ʼ‘`´]/.test(character)) pattern += "['’ʼ‘`´]";
    else if (/[-‐‑–]/.test(character)) pattern += '[\\-‐‑–]';
    else if (character === ' ') pattern += '\\s+';
    else {
      const cases = [character, character.toLowerCase(), character.toUpperCase()];
      const forms = new Set(/[\x21-\x7f]/.test(character) ? [character] : cases.flatMap(form => [form.normalize('NFC'), form.normalize('NFD')]));
      pattern += forms.size > 1 ? `(?:${[...forms].map(escape).join('|')})` : escape(character);
    }
  }
  const last = [...phrase].at(-1)!;
  return pattern + (isSpaced.test(last) ? `(?!${spaced})` : '');
}

const startsSpaced = (phrase: string) => isSpaced.test([...phrase][0]);

// Finds phrases as whole words. The empty lookahead also finds phrases that overlap.
export function findPhrases(text: string, phrases: string[]) {
  const longest = phrases.map(phrase => phrase.normalize('NFC')).sort((a, b) => b.length - a.length);
  const any = (list: string[]) => `(?=(${list.map(phrasePattern).join('|')}))`;
  const words = longest.filter(phrase => startsSpaced(phrase));
  const others = longest.filter(phrase => !startsSpaced(phrase));
  const found: Match[] = [];
  for (const [list, before] of [[words, `(?<!${spaced})`], [others, '']] as const) {
    if (!list.length) continue;
    for (const { index, 1: value } of text.matchAll(new RegExp(before + any(list), 'giv'))) {
      found.push({ kind: 'NAME', start: index, end: index + value.length, key: fold(value) });
    }
  }
  return found;
}

const common = new Set(('a again all also an and any april are as at august be best but by can cc customer date day dear december do ' +
  'everyone for february fri friday from fw fwd good hello her here hey hi his how i if in is it its january july june just kind ' +
  'let madam march may miss mon monday mr mrs ms my no not note november october of on one or order our please prof dr re regards ' +
  'sat saturday send september she he sincerely sir so subject sun sunday support team thank thanks that the their then there these ' +
  'they this thu thursday to today tomorrow tue tuesday was we wed wednesday were what when where who why will with yes you your yours').split(' '));
const capitalized = String.raw`(?<![\p{L}\p{M}\p{N}])\p{Lu}(?:\.|[\p{L}\p{M}'’\-]{1,30})(?![\p{L}\p{M}])`;
const particle = '(?:de|del|della|da|di|dos|la|le|van|von|der|den|ter|bin|ibn|al|el|y) ';
const sequences = new RegExp(`${capitalized}(?:[ \\u00a0](?:${particle}){0,2}${capitalized}){0,3}`, 'gu');
const greeted = new RegExp(String.raw`(?<!\p{L})(?:[Dd]ear|[Hh]i|[Hh]ello|[Hh]ey|Mrs?|Ms|Miss|Dr|Prof|[Rr]egards|[Tt]hanks|[Ss]incerely|[Cc]heers)[.,]?\s{1,3}(${capitalized})(?! \p{Lu})`, 'gu');

// Likely names outside the parts already masked, the most frequent first.
export function suggestNames(text: string, masked: Match[], phrases: string[]) {
  const parts = new Set(phrases.flatMap(phrase => fold(phrase).split(' ')));
  const found = new Map<string, { name: string; count: number }>();
  let next = 0;
  const consider = (value: string, start: number) => {
    while (next < masked.length && masked[next].end <= start) next++;
    if (next < masked.length && masked[next].start < start + value.length) return;
    const name = value.replace(/['’]s?$/, '');
    if (!/\p{Ll}/u.test(name)) return;
    const entry = found.get(fold(name));
    if (entry) entry.count++;
    else found.set(fold(name), { name, count: 1 });
  };
  for (const { 0: sequence, index } of text.matchAll(sequences)) {
    let chunk = '';
    let start = index;
    let at = index;
    for (const word of [...sequence.split(/[ \u00a0]/), '']) {
      if (word && !common.has(word.toLowerCase())) {
        if (!chunk) start = at;
        chunk += (chunk && ' ') + word;
      } else {
        if (/ \p{Lu}/u.test(chunk) && /^\p{Lu}/u.test(chunk) || parts.has(fold(chunk.replace(/['’]s?$/, '')))) consider(chunk, start);
        chunk = '';
      }
      at += word.length + 1;
    }
  }
  next = 0;
  for (const match of text.matchAll(greeted)) {
    if (!common.has(match[1].toLowerCase())) consider(match[1], match.index + match[0].length - match[1].length);
  }
  return [...found.values()].sort((a, b) => b.count - a.count).slice(0, 12).map(({ name }) => name);
}
