export type Contents = {
  title: string;
  text: string;
  rows: [string, string][];
  notes: string[];
  copy?: [label: string, text: string];
  // Where the real host sits in a web address, and the address to open.
  host?: [start: number, end: number];
  open?: string;
};

// Backslashes escape the next character in Wi-Fi, MECARD and vCard text.
const unescape = (text: string) => text.replace(/\\(.)/gs, '$1');
const unescapeLines = (text: string) => text.replace(/\\(.)/gs, (_, next) => /n/i.test(next) ? '\n' : next);
const split = (text: string, separator: string) => {
  const parts = [''];
  for (const [part] of text.matchAll(/\\.|[^\\]|\\$/gs)) {
    if (part === separator) parts.push('');
    else parts[parts.length - 1] += part;
  }
  return parts;
};
const rowsOf = (rows: [string, string | undefined][]) => rows.filter((row): row is [string, string] => Boolean(row[1]));

function decode(text: string) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function fields(text: string) {
  const found: [string, string][] = [];
  for (const part of split(text, ';')) {
    const colon = part.indexOf(':');
    if (colon > 0) found.push([part.slice(0, colon).trimStart().toUpperCase(), part.slice(colon + 1)]);
  }
  return found;
}

function wifi(text: string): Contents | undefined {
  const values = new Map(fields(text.slice(5)).reverse());
  // Bare quotes around a value only mark it as text. Quotes that belong to it are escaped.
  const read = (key: string) => unescape((values.get(key) ?? '').replace(/^"(.*[^\\])"$/s, '$1'));
  const name = read('S');
  if (!name) return;
  const security = read('T');
  const open = !security || /^nopass$/i.test(security);
  const password = open ? '' : read('P');
  return {
    title: 'This code joins a Wi-Fi network',
    text,
    rows: rowsOf([
      ['Network name', name],
      ['Password', password],
      ['Security', open ? 'No password' : security],
      ['Hidden network', /^true$/i.test(values.get('H') ?? '') ? 'Yes' : ''],
    ]),
    notes: [],
    copy: password ? ['Copy password', password] : ['Copy network name', name],
  };
}

const labels: Record<string, string> = {
  FN: 'Name', TEL: 'Phone', EMAIL: 'Email', ORG: 'Company', TITLE: 'Job title', ADR: 'Address', URL: 'Website',
  BDAY: 'Birthday', NOTE: 'Note',
};

function contact(text: string): Contents {
  const card = /^MECARD:/i.test(text);
  const lines: [string, string][] = card ? fields(text.slice(7)) :
    text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).flatMap(line => {
      const match = /^(?:[\w-]+\.)?([\w-]+)(?:;(?:"[^"]*"|[^":])*)?:(.*)$/s.exec(line);
      return match ? [[match[1].toUpperCase(), match[2]] as [string, string]] : [];
    });
  const rows: [string, string][] = [];
  for (const [key, value] of lines) {
    // The structured name is family first. vCards normally carry the full name as well.
    const isName = key === 'N' && (card || !lines.some(([other, name]) => other === 'FN' && name));
    const label = isName ? 'Name' : labels[key];
    if (!label) continue;
    const parts = isName ? split(value, card ? ',' : ';').slice(0, 2).reverse() :
      ['ORG', 'ADR'].includes(key) ? split(value, ';') : [value];
    const plain = parts.map(part => unescapeLines(part).trim()).filter(Boolean).join(isName ? ' ' : ', ');
    if (plain) rows.push([label, plain]);
  }
  return { title: 'This code adds a contact', text, rows, notes: [] };
}

function email(text: string): Contents {
  let rows: [string, string | undefined][];
  if (/^MATMSG:/i.test(text)) {
    const values = new Map(fields(text.slice(7)).reverse());
    rows = [['To', values.get('TO')], ['Subject', values.get('SUB')], ['Message', values.get('BODY')]];
    rows = rows.map(([label, value]) => [label, value && unescape(value)]);
  } else {
    const [to, query = ''] = text.replace(/^mailto:/i, '').split(/\?(.*)/s);
    const values = new Map(query.split('&').map(part => {
      const [key, value = ''] = part.split(/=(.*)/s);
      return [key.toLowerCase(), decode(value)];
    }));
    rows = [['To', decode(to) || values.get('to')], ['Cc', values.get('cc')], ['Bcc', values.get('bcc')],
      ['Subject', values.get('subject')], ['Message', values.get('body')]];
  }
  const [address] = rowsOf(rows);
  return { title: 'This code starts an email', text, rows: rowsOf(rows), notes: [], copy: address?.[0] === 'To' ? ['Copy address', address[1]] : undefined };
}

function phone(text: string): Contents {
  const [, scheme = 'tel', number, , rest = ''] = /^(?:(\w+):)?([^:?]*)([:?](.*))?$/s.exec(text)!;
  const message = /^tel$/i.test(scheme) ? '' : text.includes('?') && /^body=/i.test(rest) ? decode(rest.slice(5)) : rest;
  return {
    title: /^tel$/i.test(scheme) ? 'This code calls a phone number' : 'This code starts a text message',
    text,
    rows: rowsOf([['Number', decode(number)], ['Message', message]]),
    notes: [],
    copy: ['Copy number', decode(number)],
  };
}

function website(text: string): Contents | undefined {
  if (!URL.canParse(text)) return;
  const url = new URL(text);
  // Browsers accept any mix of slashes here, and the real host follows the last @.
  const [lead] = /^https?:[\\/]*/i.exec(text)!;
  const [authority] = /^[^\\/?#]*/.exec(text.slice(lead.length))!;
  const start = lead.length + authority.lastIndexOf('@') + 1;
  const end = lead.length + authority.replace(/:\d*$/, '').length;
  const host = text.slice(start, end);
  const notes: string[] = [];
  if (start > lead.length) notes.push('Everything before the @ is a sign-in name, not the website. This address leads to ' + url.hostname + '.');
  if (/[^\0-\x7f]/.test(host)) {
    const mixed = host.split('.').some(label => /\p{Script=Latin}/u.test(label) && /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(label));
    notes.push((mixed ? 'This name mixes letters from different alphabets, a common way to imitate another website.' :
      'This name has letters that can look like other letters.') + ' Browsers know it as ' + url.hostname + '.');
  } else if (/(^|\.)xn--/i.test(host)) {
    notes.push('A name with “xn--” stands for letters outside A to Z. A browser may show it as a name that looks like another website.');
  } else if (host.toLowerCase() !== url.hostname) {
    notes.push('This name is written in an unusual way. Browsers read it as ' + url.hostname + '.');
  }
  if (/^[\d.]+$|^\[/.test(url.hostname)) notes.push('This address is a number instead of a name, which is unusual for a public website.');
  return { title: 'This code opens a website', text, rows: [], notes, copy: ['Copy address', text], host: [start, end], open: url.href };
}

// Schemes that run code or carry a page or file themselves.
const risky = /^(javascript|vbscript|data|file|blob|filesystem|view-source):/i;

export function describe(text: string): Contents {
  const plain = { title: 'This code holds text', text, rows: [], notes: [] };
  // Browsers skip leading blanks, and tabs and line breaks anywhere, before they read a scheme.
  const start = text.replace(/^[\0-\x20]+/, '');
  const link = start.trimEnd();
  const scheme = /^[a-z][a-z\d+.-]*:/i.exec(start.replace(/[\t\r\n]/g, ''))?.[0].toLowerCase();
  if (scheme && risky.test(scheme)) {
    return { ...plain, title: 'This code holds a risky link', notes: ['It starts with “' + scheme +
      '”, so it can run code or show a made-up page instead of opening a website. This page won’t open it.'] };
  }
  if (/^WIFI:/i.test(link)) return wifi(link) ?? plain;
  if (/^(BEGIN:VCARD\s|MECARD:)/i.test(link)) return contact(link);
  if (/^(mailto:|MATMSG:)/i.test(link)) return email(link);
  if (/^(tel|sms|smsto|mms|mmsto):/i.test(link)) return phone(link);
  if (/^https?:/i.test(link)) {
    if (!/[\s\p{Cc}\p{Cf}]/u.test(link)) return website(link) ?? plain;
    return { ...plain, notes: ['It starts like a web address but has spaces or hidden characters in it, so this page won’t open it.'] };
  }
  if (/^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/.test(link)) return email(link);
  if (/^\+[\d ().-]{6,}$/.test(link)) return phone(link);
  if (scheme && /^\S+$/.test(link)) {
    return { ...plain, title: 'This code may open an app', notes: ['It starts with “' + scheme +
      '”, which is not a website. An app decides what happens next. This page won’t open it.'] };
  }
  return plain;
}

// Splits text so characters that hide or reorder it can be shown as codes.
export function reveal(text: string): { text: string; hidden: boolean }[] {
  return text.split(/([\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\xad\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff])/).flatMap((part, i) =>
    part ? [i % 2 ? { text: 'U+' + part.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'), hidden: true } : { text: part, hidden: false }] : []);
}
