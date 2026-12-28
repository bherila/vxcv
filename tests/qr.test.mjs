import assert from 'node:assert/strict';
import test from 'node:test';
import jsQR from 'jsqr';
import { describe, reveal } from '../tools/lib/qr-contents.ts';
import { contactText, excess, make, path, scaleFor, svg, wifiText } from '../tools/lib/qr-make.ts';
import { readCodes } from '../tools/lib/qr-read.ts';

// Like the browser's ImageData, the properties are not copied by a spread.
class Image {
  #values;
  constructor(...values) { this.#values = values; }
  get width() { return this.#values[0]; }
  get height() { return this.#values[1]; }
  get data() { return this.#values[2]; }
}

// Draws modules as an image. A color of null is transparent.
function picture(matrix, { scale = 4, dark = 0, light = 255 } = {}) {
  const size = matrix.length * scale;
  return (zoom, background) => {
    const side = Math.max(1, Math.round(size * zoom));
    const data = new Uint8ClampedArray(side * side * 4).fill(255);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const module = matrix[Math.floor(y * matrix.length / side)][Math.floor(x * matrix.length / side)];
      const value = (module ? dark : light) ?? (background === '#fff' ? 255 : 0);
      data.fill(value, (y * side + x) * 4, (y * side + x) * 4 + 3);
    }
    return new Image(side, side, data);
  };
}
// jsQR shares no code with the package that makes the codes.
function scan(matrix) {
  const { data, width, height } = picture(matrix, { scale: 3 })(1, '#fff');
  return jsQR(data, width, height);
}
const pad = matrix => {
  const wide = matrix[0].length + 8;
  const blank = () => Array(wide).fill(false);
  return [...Array.from({ length: 4 }, blank), ...matrix.map(row => [...Array(4).fill(false), ...row, ...Array(4).fill(false)]), ...Array.from({ length: 4 }, blank)];
};
const fromBits = rows => pad(rows.map(row => Array.from({ length: rows.length }, (_, x) => Boolean(row >> (rows.length - 1 - x) & 1))));

test('every version decodes to the same text and keeps a quiet zone of four modules', () => {
  const versions = new Set();
  for (let bytes = 1; bytes <= 2953; bytes += bytes < 700 ? 19 : 47) {
    const text = ('é😀漢 ' + 'x'.repeat(bytes)).slice(0, bytes);
    if (excess(text)) continue;
    const matrix = make(text);
    const found = scan(matrix);
    assert.equal(found?.data, text, String(bytes));
    versions.add(found.version);
    assert.equal(matrix.length, found.version * 4 + 25);
    for (let i = 0; i < matrix.length; i++) for (const edge of [0, 1, 2, 3]) {
      assert.ok(!matrix[edge][i] && !matrix[i][edge] && !matrix.at(-1 - edge)[i] && !matrix[i].at(-1 - edge));
    }
    assert.ok(matrix[4][4]);
  }
  assert.ok(versions.size > 35);
  assert.ok(versions.has(40));
});

test('scripts, emoji and control characters survive', () => {
  for (const text of ['0', 'é', 'ß', '漢字とカナ', 'ｶﾅ', 'مرحبا', 'שלום', 'Привет', 'नमस्ते', '👨‍👩‍👧‍👦🏴󠁧󠁢󠁥󠁮󠁧󠁿', 'a\nb\tc', '  x  ', 'HTTPS://EXAMPLE.COM/A', '\0a']) {
    assert.equal(scan(make(text))?.data, text);
  }
});

test('text can use the whole capacity, and the excess is counted in the right unit', () => {
  for (const [unit, limit] of [['7', 7089], ['A', 4296], ['x', 2953], ['é', 1476], ['漢', 984], ['😀', 738]]) {
    const most = unit.repeat(limit);
    assert.equal(excess(most), 0, unit);
    make(most);
    const over = excess(most + unit);
    assert.ok(over >= 1 && over <= 4, unit);
    assert.throws(() => make(most + unit), unit);
  }
  assert.equal(excess('x'.repeat(5_000_000)), 5_000_000 - 2953);
});

test('error correction is medium until only low fits', () => {
  // The two bits next to the top left finder pattern, unmasked, give the level.
  const level = matrix => (matrix[12][4] ? 2 : 0) + (matrix[12][5] ? 1 : 0) ^ 0b10;
  assert.equal(level(make('x')), 0);
  assert.equal(level(make('x'.repeat(2331))), 0);
  assert.equal(level(make('x'.repeat(2332))), 1);
});

test('the drawn path and the SVG cover exactly the dark modules', () => {
  const matrix = make('https://example.com/path');
  const drawn = matrix.map(row => row.map(() => false));
  for (const [, x, y, width, back] of path(matrix).matchAll(/M(\d+) (\d+)h(\d+)v1H(\d+)z/g)) {
    assert.equal(x, back);
    for (let i = 0; i < +width; i++) drawn[y][+x + i] = true;
  }
  assert.deepEqual(drawn, matrix);
  assert.match(svg(matrix), new RegExp(`^<svg [^>]*viewBox="0 0 ${matrix.length} ${matrix.length}"[^>]*><path fill="#fff"`));
  for (const text of ['x', 'x'.repeat(2953)]) assert.ok(make(text).length * scaleFor(make(text)) >= 1200);
});

const wifi = (name, password = 'long password', security = 'WPA', hidden = false) => wifiText({ name, password, security, hidden });

test('Wi-Fi details are escaped as readers expect', () => {
  assert.equal(wifi('Harbor Guest'), 'WIFI:T:WPA;S:Harbor Guest;P:long password;;');
  assert.equal(wifi('a\\b;c,d:e"f', '\\;,:"'), 'WIFI:T:WPA;S:a\\\\b\\;c\\,d\\:e\\"f;P:\\\\\\;\\,\\:\\";;');
  assert.equal(wifi('CAFE', 'ABCDEF1234', 'WEP', true), 'WIFI:T:WEP;S:"CAFE";P:ABCDEF1234;H:true;;');
  assert.equal(wifi('"CAFE"'), 'WIFI:T:WPA;S:\\"CAFE\\";P:long password;;');
  assert.equal(wifi('Open', 'left over', 'nopass'), 'WIFI:T:nopass;S:Open;;');
});

test('Wi-Fi details read back exactly', () => {
  const names = ['a', '2024', 'deadbeef', '"CAFE"', '"', '""', '\\', '\\\\', 'end\\', ';', ';;', 'P:x;T:WEP', '  pad ', 'Café ☕', '家', ':'];
  for (const name of names) for (const password of ['12345678', ';H:true;', '"quoted"', 'ends\\', ' spaces ']) {
    const { title, rows, copy } = describe(wifi(name, password));
    assert.equal(title, 'This code joins a Wi-Fi network');
    assert.deepEqual(rows, [['Network name', name], ['Password', password], ['Security', 'WPA']]);
    assert.deepEqual(copy, ['Copy password', password]);
  }
  assert.deepEqual(describe(wifi('Open', '', 'nopass', true)).rows, [['Network name', 'Open'], ['Security', 'No password'], ['Hidden network', 'Yes']]);
  assert.deepEqual(describe('wifi:S:"Quoted name";P:"secret";T:WPA;;').rows.slice(0, 2), [['Network name', 'Quoted name'], ['Password', 'secret']]);
  for (const text of ['WIFI:', 'WIFI:;;', 'WIFI:T:WPA;P:x;;']) assert.equal(describe(text).title, 'This code holds text');
});

test('contacts are vCard 3.0 with separate given and family names', () => {
  const contact = { given: ' Ana, María ', family: 'O\\Neil; Jr', phone: '+1 555 0100', email: 'ana@example.com' };
  const text = contactText(contact);
  assert.equal(text, ['BEGIN:VCARD', 'VERSION:3.0', 'N:O\\\\Neil\\; Jr;Ana\\, María;;;', 'FN:Ana\\, María O\\\\Neil\\; Jr',
    'TEL:+1 555 0100', 'EMAIL:ana@example.com', 'END:VCARD', ''].join('\r\n'));
  assert.deepEqual(describe(text).rows, [['Name', 'Ana, María O\\Neil; Jr'], ['Phone', '+1 555 0100'], ['Email', 'ana@example.com']]);
  // A line break pasted into a field cannot add lines of its own.
  assert.doesNotMatch(contactText({ given: 'a\nTEL:1\r\nb', family: '', phone: '', email: '' }), /^TEL/m);
  assert.match(contactText({ given: '', family: '', phone: '', email: 'x@example.com' }), /\r\nN:;;;;\r\nFN:x@example.com\r\n/);
});

test('other contact forms are understood', () => {
  assert.deepEqual(describe('BEGIN:VCARD\nVERSION:3.0\nN:Doe;Jo;;;\nitem1.TEL;TYPE="a:b",cell:555-0100\nADR:;;1 Main\\, St;Town;;;\nNOTE:one\\ntwo thr\n ee\nX-SECRET:x\nEND:VCARD').rows,
    [['Name', 'Jo Doe'], ['Phone', '555-0100'], ['Address', '1 Main, St, Town'], ['Note', 'one\ntwo three']]);
  assert.deepEqual(describe('MECARD:N:Doe,Jo;TEL:5550100;EMAIL:jo@example.com;;').rows, [['Name', 'Jo Doe'], ['Phone', '5550100'], ['Email', 'jo@example.com']]);
});

const site = text => {
  const { host, open, notes } = describe(text);
  return [host && text.slice(...host), open && new URL(open).hostname, notes.length];
};

test('the emphasized part of a link is the host a browser would open', () => {
  assert.deepEqual(site('https://example.com/menu?table=4'), ['example.com', 'example.com', 0]);
  assert.deepEqual(site('HTTPS://EXAMPLE.COM:8443/A'), ['EXAMPLE.COM', 'example.com', 0]);
  assert.deepEqual(site('https://example.com?@evil.example'), ['example.com', 'example.com', 0]);
  assert.deepEqual(site('https://example.com/@evil.example#a@b'), ['example.com', 'example.com', 0]);
  assert.deepEqual(site('  https://example.com\n').slice(1), ['example.com', 0]);
  for (const text of ['https://bank.example@evil.example/x', 'https://bank.example:443@evil.example', 'http://a@b@evil.example:80/',
    'https://bank.example%2F@evil.example']) {
    assert.deepEqual(site(text), ['evil.example', 'evil.example', 1], text);
  }
  for (const text of ['https:evil.example', 'https:/\\/evil.example\\@bank.example']) {
    assert.deepEqual(site(text), ['evil.example', 'evil.example', 0], text);
  }
  assert.deepEqual(site('http://[::1]:80/'), ['[::1]', '[::1]', 1]);
});

test('imitated names are explained', () => {
  const note = text => describe(text).notes.join(' ');
  assert.match(note('https://раypal.example/'), /different alphabets.*xn--/);
  assert.match(note('https://аррӏе.example/'), /look like other letters.*xn--/);
  assert.match(note('https://münchen.example/'), /look like other letters.*xn--/);
  assert.match(note('https://xn--80ak6aa92e.com/'), /xn--/);
  assert.match(note('https://ex%61mple.com/'), /Browsers read it as example\.com/);
  assert.match(note('http://3232235777/'), /192\.168\.1\.1.*number/);
  assert.match(note('http://0x7f.1/'), /127\.0\.0\.1/);
});

test('only plain web addresses can be opened', () => {
  for (const text of ['javascript:alert(1)', 'JavaScript:alert(1)//https://example.com', ' \x01javascript:alert(1)', 'java\nscript:alert(1)',
    'java\tscript:alert(document.domain)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'file:///etc/passwd', 'blob:https://example.com/x',
    'view-source:https://example.com']) {
    const { title, open, notes } = describe(text);
    assert.equal(title, 'This code holds a risky link', text);
    assert.equal(open, undefined);
    assert.equal(notes.length, 1);
  }
  for (const text of ['intent://scan/#Intent;scheme=x;end', 'exampleapp://pay?to=1', 'otpauth://totp/a?secret=b', 'bitcoin:abc', 'market://details?id=x', 'geo:1,2', 'ftp://example.com']) {
    assert.equal(describe(text).title, 'This code may open an app', text);
    assert.equal(describe(text).open, undefined);
  }
  for (const text of ['https://exa\u200bmple.com', 'https://example.com/\u202efdp.exe', 'https://example.com and more', 'https://exam\nple.com', 'https://', 'http://%', 'https://a b']) {
    assert.equal(describe(text).title, 'This code holds text', text);
    assert.equal(describe(text).open, undefined, text);
  }
});

test('email, phone and text messages show who they reach', () => {
  assert.deepEqual(describe('mailto:jo%40example.com?subject=Hi%20there&body=a%0Ab&cc=x@example.com').rows,
    [['To', 'jo@example.com'], ['Cc', 'x@example.com'], ['Subject', 'Hi there'], ['Message', 'a\nb']]);
  assert.deepEqual(describe('MATMSG:TO:jo@example.com;SUB:a\\;b;BODY:c;;').rows, [['To', 'jo@example.com'], ['Subject', 'a;b'], ['Message', 'c']]);
  assert.deepEqual(describe('jo@example.com').rows, [['To', 'jo@example.com']]);
  assert.deepEqual(describe('tel:+1-555-0100').rows, [['Number', '+1-555-0100']]);
  assert.deepEqual(describe('SMSTO:+15550100:JOIN: now').rows, [['Number', '+15550100'], ['Message', 'JOIN: now']]);
  assert.deepEqual(describe('sms:+15550100?body=a%20b').rows, [['Number', '+15550100'], ['Message', 'a b']]);
  assert.equal(describe('mailto:%E0%A4%A').title, 'This code starts an email');
});

test('ordinary text stays text', () => {
  for (const text of ['', ' ', 'hello', 'Note: buy milk', '12:30', '4006381333931', 'a@b', '<img src=x>', 'www.example.com', '\\', ':', '漢字: x y']) {
    assert.equal(describe(text).title, 'This code holds text', text);
    assert.equal(describe(text).text, text);
  }
});

test('characters that hide or reorder text are shown as codes', () => {
  assert.deepEqual(reveal('a\u202eb\r\n\tc'), [{ text: 'a', hidden: false }, { text: 'U+202E', hidden: true }, { text: 'b\r\n\tc', hidden: false }]);
  assert.deepEqual(reveal('\0').map(part => part.text), ['U+0000']);
  assert.deepEqual(reveal('👨‍👩‍👧 مرحبا').length, 1);
});

test('codes read in either polarity, on transparent backgrounds and at odd sizes', async () => {
  const matrix = make('https://example.com/ünï?x=1');
  for (const options of [{}, { scale: 1 }, { scale: 2 }, { scale: 3 }, { scale: 23 }, { dark: 255, light: 0 }, { dark: 0, light: null },
    { dark: 255, light: null }, { dark: null, light: 255 }, { dark: 90, light: 150 }]) {
    assert.deepEqual(await readCodes(picture(matrix, options)), ['https://example.com/ünï?x=1'], JSON.stringify(options));
  }
  for (const turned of [matrix.toReversed(), matrix[0].map((_, x) => matrix.map(row => row[x]))]) {
    assert.deepEqual(await readCodes(picture(turned)), ['https://example.com/ünï?x=1']);
  }
});

test('kanji mode and unmarked Latin-1 codes from other encoders are read', async () => {
  const kanji = [2081151, 1066561, 1524829, 1524829, 1531741, 1068609, 2086271, 6400, 424656, 830691, 1768382, 233220, 677525, 6434,
    2087638, 1065665, 1525769, 1528082, 1529172, 1068697, 2082211];
  const latin = [2082687, 1072705, 1527901, 1531229, 1529949, 1072705, 2086271, 2560, 325054, 242081, 1103541, 1022251, 2053499, 5321,
    2086793, 1072476, 1525833, 1525444, 1531319, 1067072, 2081277];
  assert.deepEqual(await readCodes(picture(fromBits(kanji))), ['漢字']);
  assert.deepEqual(await readCodes(picture(fromBits(latin))), ['café']);
});

test('several codes are all found, and repeated ones are listed once', async () => {
  const [a, b] = [make('first'), make('other')];
  const sheet = [...a.map((row, y) => [...row, ...b[y]]), ...a.map((row, y) => [...b[y], ...row])];
  assert.deepEqual((await readCodes(picture(sheet))).toSorted(), ['first', 'other']);
});

test('an image without a code gives nothing', async () => {
  assert.deepEqual(await readCodes(picture([[false]])), []);
  assert.deepEqual(await readCodes(picture(Array.from({ length: 90 }, (_, y) => Array.from({ length: 90 }, (_, x) => (x * y * 7919 + x * 31 + y) % 11 < 5)))), []);
});
