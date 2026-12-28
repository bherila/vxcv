import assert from 'node:assert/strict';
import test from 'node:test';
import { Session } from '../tools/lib/mask.ts';

const mask = (text, phrases = [], off = [], session = new Session()) => session.mask(text, off, phrases);
const masked = (...args) => mask(...args).text;
function roundTrip(text, phrases = [], off = []) {
  const session = new Session();
  const result = session.mask(text, off, phrases);
  assert.equal(session.restore(result.text).text, text);
  return result;
}
function each(cases, ...rest) {
  for (const [text, expected] of cases) {
    assert.equal(masked(text, ...rest), expected, text);
    roundTrip(text, ...rest);
  }
}
const unchanged = (...texts) => each(texts.map(text => [text, text]));

test('the sample from the design is masked and restored exactly', () => {
  const text = 'Hi team,\n\nPriya Raman called about order 48213. She paid with 4111 1111 1111 1111 and wants the refund confirmed at priya.raman@example.com.\n\n' +
    'Her phone is (555) 014-2290. Marcus Webb can approve it: marcus@example.com or 555-014-2291.\n\nThe error came from 203.0.113.24. Priya has called twice.';
  const { text: result, counts, names, spans, held } = roundTrip(text, ['Priya', 'Priya Raman']);
  assert.equal(result, 'Hi team,\n\n[NAME 1] called about order 48213. She paid with [CARD 1] and wants the refund confirmed at [EMAIL 1].\n\n' +
    'Her phone is [PHONE 1]. Marcus Webb can approve it: [EMAIL 2] or [PHONE 2].\n\nThe error came from [IP 1]. [NAME 2] has called twice.');
  assert.deepEqual(counts, { CARD: 1, SSN: 0, IBAN: 0, LINK: 0, EMAIL: 2, IP: 1, PHONE: 2, NAME: 2, LABEL: 0 });
  assert.deepEqual(names, ['Marcus Webb']);
  assert.equal(held, 8);
  assert.equal(result.slice(spans[0], spans[1]), '[NAME 1]');
  assert.equal(result.slice(spans.at(-2), spans.at(-1)), '[NAME 2]');
  assert.deepEqual({ ...mask('') }, { text: '', spans: new Uint32Array(), counts: { ...counts, CARD: 0, EMAIL: 0, IP: 0, PHONE: 0, NAME: 0 }, absent: [], names: [], held: 0 });
});

test('email addresses', () => {
  each([
    ['Ada <ada+news@mail.example.com>, bob_1@example.com.', 'Ada <[EMAIL 1]>, [EMAIL 2].'],
    ["o'brien@example.com 'ada@example.com' _ada@example.com_ **ada@example.com**", "[EMAIL 1] '[EMAIL 2]' _[EMAIL 2]_ **[EMAIL 2]**"],
    ['mailto:ada@example.com?subject=x ada@example.com-', 'mailto:[EMAIL 1]?subject=x [EMAIL 1]-'],
    ['jürgen@müller.example 用户@例子.公司', '[EMAIL 1] [EMAIL 2]'],
    ['邮箱是ada@example.com请联系', '邮箱是[EMAIL 1]请联系'],
    ['a@b.co,c@d.co;e@f.co', '[EMAIL 1],[EMAIL 2];[EMAIL 3]'],
  ]);
  unchanged('@ada a@ @b.com ada@localhost react@18.2.0 a @ b.com', '@', '@@@@', 'x@.com x@-.com');
});

test('phone numbers, and the dates and order numbers that look like them', () => {
  for (const phone of ['(555) 014-2290', '(555)014-2290', '555-014-2290', '555.014.2290', '555 014 2290', '555‑014‑2290', '1-555-014-2290',
    '+15550142290', '+1 (555) 014-2290', '+1.555.014.2290', '+44 20 7946 0958', '+44 (0)20 7946 0958', '+49 (0) 30 1234567', '+33 1 23 45 67 89',
    '+91-98765-43210', '0044 20 7946 0958', '020 7946 0958', '(020) 7946 0958', '07700 900123', '01 23 45 67 89', '123-456-7890']) {
    each([['Call ' + phone + '.', 'Call [PHONE 1].'], ['(' + phone + ')', '([PHONE 1])'], ['到' + phone + '。', '到[PHONE 1]。'],
      [phone + ' 2024-12-28 10:30', '[PHONE 1] 2024-12-28 10:30'], ['2024-12-28 ' + phone + ', ' + phone, '2024-12-28 [PHONE 1], [PHONE 1]']]);
  }
  each([
    ['Phone: 5550142290, order 5550142299', 'Phone: [PHONE 1], order 5550142299'],
    ['{"phone_number":"5550142290"}', '{"phone_number":"[PHONE 1]"}'],
    ['call me at 555-0142', 'call me at [PHONE 1]'],
    ['+44 20 7946 0958 10:30', '[PHONE 1] 10:30'],
    ['555-014-2290 x12', '[PHONE 1] x12'],
  ]);
  unchanged('2024-12-28', '28.12.2024 10:30:45', '12/28/2024 08:15', '01/02/2024 1234', 'call on 2024-12-28', 'call on 28.12.2024',
    '1735689600', '1735689600123', 'order 48213', 'Order 5550142290', 'Order 112-1234567-1234567', 'ORD-555-123-4567', '#555-123-4567',
    'INV-2024-000123', 'ISBN 978-0-306-40615-7', '1,234,567.89', '3.14159265358979', '2024-12-28T10:30:00+05:30', '1+2345678');
  // One number in two formats is one value.
  assert.equal(masked('(555) 014-2290 or 555-014-2290 or +1 555 014 2290'), '[PHONE 1] or [PHONE 1] or [PHONE 2]');
});

test('a phone number found once is masked as plain digits too', () => {
  const session = new Session();
  const text = 'Call (555) 014-2290. Record 5550142290, order 5550142299, +1 555 014 2291 and 5550142291.';
  const { text: masked } = session.mask(text, [], []);
  assert.equal(masked, 'Call [PHONE 1]. Record [PHONE 1], order 5550142299, [PHONE 2] and [PHONE 2].');
});

test('restoring accepts labels with other spacing', () => {
  const session = new Session();
  session.mask('Ann', [], ['Ann']);
  assert.equal(session.restore('[NAME1], [NAME  1], NAME1 and NAME  1').text, 'Ann, Ann, NAME1 and NAME  1');
});

test('card numbers need a known prefix, a matching length and a valid check digit', () => {
  for (const card of ['4111111111111111', '4111 1111 1111 1111', '4111-1111-1111-1111', '4111.1111.1111.1111', '378282246310005', '3782 822463 10005',
    '5555 5555 5555 4444', '6011111111111117', '30569309025904', '3530111333300000', '2223003122003222']) {
    each([['Card ' + card + '.', 'Card [CARD 1].'], ['卡号' + card + '。', '卡号[CARD 1]。'], ['12 ' + card + ' 7', '12 [CARD 1] 7']]);
  }
  unchanged('4111 1111 1111 1112', '1234567890123456', '9111111111111111', '4.532015112830366', '0.4532015112830366', '41111111111111114111111111111111',
    '4111  1111 1111 1111');
});

test('IP addresses, but not versions, times or code', () => {
  each([
    ['203.0.113.24, 203.0.113.0/24, 203.0.113.24.', '[IP 1], [IP 2]/24, [IP 1].'],
    ['2001:db8::1 [2001:db8::1]:443', '[IP 1] [[IP 1]]:443'],
    ['addr:2001:db8::1 IP:2001:db8::2。是2001:db8::3是', 'addr:[IP 1] IP:[IP 2]。是[IP 3]是'],
    ['2001:0db8:85a3:0000:0000:8a2e:0370:7334. ::1 fe80::1%eth0 ::ffff:203.0.113.5', '[IP 1]. [IP 2] [IP 3]%eth0 [IP 4]'],
  ]);
  assert.equal(masked('2001:db8::1 2001:DB8:0::1'), '[IP 1] [IP 1]');
  unchanged('256.1.1.1', '1.2.3.4.5', 'v1.2.3.4', '10:30:45', 'std::vector a::b :: foo::1a2 foo::abc1', '00:1a:2b:3c:4d:5e', '1.2.3', '::ffff:999.1.1.1');
});

test('Social Security numbers, IBANs and links', () => {
  assert.equal(masked('078-05-1120, SSN 078051120, ssn: 078 05 1120'), '[SSN 1], SSN [SSN 1], ssn: [SSN 1]');
  unchanged('000-12-3456', '666-12-3456', '123-00-4567', '123-45-0000', '078051120', '1078-05-11201');
  each([
    ['IBAN: GB82 WEST 1234 5698 7654 32 is mine', 'IBAN: [IBAN 1] is mine'],
    ['DE89370400440532013000 and BE68 5390 0754 7034 PLEASE', '[IBAN 1] and [IBAN 2] PLEASE'],
  ]);
  unchanged('GB82 WEST 1234 5698 7654 33', 'AB12 is a room', 'da39a3ee5e6b4b0d3255bfef95601890');
  each([
    ['See https://example.com/a?b=c&d=e. (http://example.com/x_(y)) [z](https://example.com/z)', 'See [LINK 1]. ([LINK 2]) [z]([LINK 3])'],
    ['http://203.0.113.24/login?email=ada@example.com', '[LINK 1]'],
    ['"www.example.com", <a href="https://example.com">', '"[LINK 1]", <a href="[LINK 2]">'],
    ['postgres://ada:secret@db.example.com:5432/x', '[LINK 1]'],
    ['请看https://example.com。谢谢', '请看[LINK 1]。谢谢'],
  ]);
  // Paths are case-sensitive, so these are two links.
  assert.equal(masked('https://example.com/a https://example.com/A'), '[LINK 1] [LINK 2]');
  unchanged('a // comment', '://', 'https://', 'www.', 'example.com');
});

test('switching a type off leaves it alone, counts it, and uncovers what is inside', () => {
  const text = 'http://203.0.113.24/x ada@example.com';
  assert.equal(masked(text, [], ['LINK']), 'http://[IP 1]/x [EMAIL 1]');
  const { text: result, counts } = mask(text, ['ada'], ['LINK', 'IP', 'EMAIL']);
  assert.equal(result, 'http://203.0.113.24/x [NAME 1]@example.com');
  assert.deepEqual([counts.LINK, counts.IP, counts.EMAIL, counts.NAME], [1, 1, 1, 1]);
});

test('phrases match whole words in any case and script', () => {
  each([
    ['Priya Raman, Priya, Priyanka, Raman', '[NAME 1], [NAME 2], Priyanka, Raman'],
    ["Priya's Priya’s Priya-Ann Priya_x2 Priya2", "[NAME 1]'s [NAME 1]’s [NAME 1]-Ann [NAME 1]_x2 Priya2"],
  ], ['Priya', 'Priya Raman']);
  each([['José Josés Jose', '[NAME 1] Josés Jose'], ['Jose\u0301 Jose\u0301s Jose', '[NAME 1] Jose\u0301s Jose']], ['JOSÉ']);
  assert.equal(masked('José Jose\u0301 JOSÉ jose\u0301', ['José']), '[NAME 1] [NAME 1] [NAME 1] [NAME 1]');
  assert.equal(masked('O’Brien O\'BRIEN Brien', ["o'brien"]), '[NAME 1] [NAME 1] Brien');
  assert.equal(masked('Weiß WEISS', ['Weiß']), '[NAME 1] [NAME 1]');
  assert.equal(masked('Иван ИВАН Иванов. ΓΙΏΡΓΟΣ Γιώργος', ['иван', 'Γιώργος']), '[NAME 1] [NAME 1] Иванов. [NAME 2] [NAME 2]');
  // Scripts without spaces between words, also next to Latin letters.
  assert.equal(masked('请联系王小明和Priya来了。김민수가', ['王小明', 'Priya', '김민수']), '请联系[NAME 1]和[NAME 2]来了。[NAME 3]가');
  assert.equal(masked('Mary\u2011Jane, Mary-Jane', ['mary-jane']), '[NAME 1], [NAME 1]');
  assert.equal(masked('Priya\n  Raman', ['Priya Raman']), '[NAME 1]');
  // Special characters are plain text.
  each([['a.c abc $& $1 C++ C+ (x) \\d 5', '[NAME 1] abc [NAME 2] [NAME 3] [NAME 4] C+ [NAME 5] [NAME 6] 5']], ['a.c', '$&', '$1', 'C++', '(x)', '\\d']);
  assert.deepEqual(mask('Ada', ['Ada', 'Bob', 'ADA']).absent, ['Bob']);
});

test('overlapping matches leave no part of either readable', () => {
  assert.equal(masked('priya.raman@example.com wrote', ['Priya', 'Raman']), '[EMAIL 1] wrote');
  assert.equal(masked('Ana Maria Lopez Diaz', ['Ana Maria', 'Maria Lopez Diaz']), '[NAME 1]');
  assert.equal(masked('call 555-014-2290 now', ['call 555']), '[PHONE 1] now');
  assert.equal(masked('Ada <ada@example.com> x', ['Ada <ada@example.com>']), '[NAME 1] x');
  assert.equal(masked('王小明', ['小明', '王小明']), '[NAME 1]');
  // The joined value is not mixed up with the phone number inside it.
  const session = new Session();
  const text = 'call 555-014-2290 or 555-014-2290';
  const result = session.mask(text, [], ['call 555']).text;
  assert.equal(result, '[PHONE 1] or [PHONE 2]');
  assert.equal(session.restore(result).text, text);
});

test('a value written in several ways restores to its most common form', () => {
  const restored = (text, phrases = []) => {
    const session = new Session();
    session.mask(text, [], phrases);
    return session.restore('[NAME 1][EMAIL 1][PHONE 1]').text.replace(/\[.*?\]/g, '');
  };
  assert.equal(restored('PRIYA priya Priya Priya', ['priya']), 'Priya');
  assert.equal(restored('PRIYA priya Priya', ['priya']), 'Priya');
  assert.equal(restored('priya', ['PRIYA']), 'priya');
  assert.equal(restored('Priya\nRaman and Priya\nRaman and priya raman', ['Priya Raman']), 'priya raman');
  assert.equal(restored('Ada@Example.com ada@example.com ada@example.com'), 'ada@example.com');
  assert.equal(restored('555-014-2290 (555) 014-2290'), '555-014-2290');
});

test('labels keep their meaning whatever changes later', () => {
  const session = new Session();
  const first = session.mask('Ada and Bob, ada@example.com', [], ['Ada', 'Bob']).text;
  assert.equal(first, '[NAME 1] and [NAME 2], [EMAIL 1]');
  assert.equal(session.mask('Bob, Cy, bob@example.com', [], ['Cy', 'Bob']).text, '[NAME 2], [NAME 3], [EMAIL 2]');
  assert.equal(session.mask('ada@example.com', ['EMAIL'], []).text, 'ada@example.com');
  assert.equal(session.mask('', [], []).held, 5);
  assert.equal(session.restore(first).text, 'Ada and Bob, ada@example.com');
  assert.equal(session.mask('BOB then ADA', [], ['Ada', 'Bob']).text, '[NAME 2] then [NAME 1]');
  assert.equal(session.restore('[NAME 1]').text, 'Ada');
});

test('labels already in the text are kept apart from ours', () => {
  const text = 'Ada: use [NAME 1], [name 1], \\[EMAIL 2\\] and [LABEL 1]. [TODO 1] x[name_1]';
  const { text: result, counts } = roundTrip(text, ['Ada']);
  assert.equal(result, '[NAME 1]: use [LABEL 1], [LABEL 2], [LABEL 3] and [LABEL 4]. [TODO 1] x[name_1]');
  assert.equal(counts.LABEL, 4);
  // Words such as "PHONE 1" in the text are headings, not labels.
  const session = new Session();
  const form = 'PHONE 1: 555-014-2290\nPhone 2: 555-014-2291';
  const { text: heads } = session.mask(form, [], []);
  assert.equal(heads, 'PHONE 1: [PHONE 1]\nPhone 2: [PHONE 2]');
  assert.equal(session.restore(heads).text, form);
  assert.equal(session.restore('PHONE 2: [PHONE 2]').text, 'PHONE 2: 555-014-2291');
  // Text around a value can look like part of its label.
  roundTrip('C:\\Users\\Ada\\x \\Ada] \\[Ada\\] [Ada] [**Ada**] 【Ada】 [ Ada ] _Ada_ `Ada` [Ada\'s] {Ada} Ada1 NAME Ada 1', ['Ada']);
});

test('restoring tolerates how AI tools rewrite labels', () => {
  const session = new Session();
  session.mask('Ada wrote to $&@example.com x$1@example.com 203.0.113.24', [], ['Ada', 'wrote to $&']);
  const cases = {
    '[NAME 1] [name 1] [Name 1]': 'Ada Ada Ada',
    '\\[NAME 1\\] \\[NAME 1] **[NAME 1]** [**NAME 1**] *\\[NAME 1\\]*': 'Ada Ada **Ada** **Ada** *Ada*',
    "[NAME 1]'s [NAME 1]’s [NAME 1's] NAME 1's [NAME 1]s": "Ada's Ada’s Ada's Ada's Adas",
    'NAME 1, **NAME 1** (NAME 1) _NAME 1_ `NAME 1`. NAME 1.': 'Ada, **Ada** (Ada) _Ada_ `Ada`. Ada.',
    '[ NAME 1 ] [NAME\u00a01] [NAME\n1] [NAME_1] [NAME\\_1] 【NAME 1】': 'Ada Ada Ada Ada Ada Ada',
    '[NAME 1][NAME 1] [NAME 1, IP 1] [[NAME 1]](x)': 'AdaAda [Ada, 203.0.113.24] [Ada](x)',
  };
  for (const [reply, expected] of Object.entries(cases)) assert.equal(session.restore(reply).text, expected);
  const { text, spans, count } = session.restore('**[**NAME 1**]** and [IP 1]');
  assert.equal(text, '****Ada**** and 203.0.113.24');
  assert.deepEqual([...spans], [4, 7, 16, 28]);
  assert.equal(count, 2);
});

test('restoring never guesses', () => {
  const session = new Session();
  session.mask('Ada, Bob, 203.0.113.24', [], ['Ada', 'Bob']);
  for (const reply of ['[NAME 12]', '[NAME 1/2]', '[NAME 1-2]', '[NAME 01]', 'NAME 1.5', 'NAME 1st', 'FULL_NAME_1', 'FILENAME 1', 'NAME\n1. First',
    'IP 1.2.3.4', '[NAMES 1]', 'NAME 12', 'x[name_1]', 'the name 1 and Name 1', '[NAME]', '[NAME one]', 'NAME1', '']) {
    assert.equal(session.restore(reply).text, reply, reply);
  }
  const { unknown, bare, unused, count } = session.restore('[NAME 1] [NAME 9] [name 8] [ADDRESS 1] [NAME 9] Name 2 [1] [see 2]');
  assert.deepEqual({ unknown, bare, unused, count },
    { unknown: ['[NAME 9]', '[name 8]', '[ADDRESS 1]'], bare: ['Name 2'], unused: ['[NAME 2]', '[IP 1]'], count: 1 });
  assert.equal(new Session().restore('[NAME 1]').text, '[NAME 1]');
  // A restored value that looks like a label is not restored again.
  const nested = new Session();
  nested.mask('Ada [NAME 1]', [], ['Ada']);
  assert.equal(nested.restore('[LABEL 1] [NAME 1]').text, '[NAME 1] Ada');
});

test('name suggestions', () => {
  const names = (text, phrases = []) => mask(text, phrases).names;
  assert.deepEqual(names('The Marcus Webb file. Marcus Webb and Ludwig van Beethoven met Mary-Jane O’Neil’s team on Monday.'),
    ['Marcus Webb', 'Ludwig van Beethoven', 'Mary-Jane O’Neil']);
  assert.deepEqual(names('Dear Zoë,\nHi Team, Hello again. Mr. Webb said so.\nRegards,\nÉmile'), ['Zoë', 'Webb', 'Émile']);
  assert.deepEqual(names('Priya Raman came. Priya left. Order Number 5. Priyanka stayed.', ['Priya Raman']), ['Priya']);
  assert.deepEqual(names('API KEY and JSON DATA. Please Call. See It'), []);
  assert.deepEqual(names('Ada Lovelace <Ada.Lovelace@example.com>', ['ada lovelace']), []);
  assert.equal(names(Array.from('ABCDEFGHIJKLMNOP', letter => letter + 'da ' + letter + 'ovelace.').join(' ')).length, 12);
});

test('random mixed text comes back exactly', () => {
  let seed = 7;
  const random = size => (seed = (seed * 48271) % 2147483647) % size;
  const pieces = ['Priya Raman', 'Priya', "O'Brien", '王小明', 'Zoë', '$&', '$1', 'ada@example.com', "o'brien@example.com", '555-014-2290', '+44 20 7946 0958',
    '4111 1111 1111 1111', '203.0.113.24', '2001:db8::1', 'https://example.com/a_(b)', 'GB82 WEST 1234 5698 7654 32', '078-05-1120', '[NAME 1]', '[name 2]',
    'NAME 1', 'Email 1', '\\[', '\\]', '[', ']', '**', '_', '\\', '`', "'s", '1', '2', 'NAME', 'IP', '(', ')', '.', ',', ':', '@', '-', '/', '+', '\n', '\n\n',
    ' ', ' ', ' ', ' ', '\u00a0', '😀', '\ud83d', '\u0301', '【', '】', 'and', 'x', '2024-12-28', '10:30', '48213', '\t'];
  const phrases = ['Priya Raman', 'Priya', "O'Brien", '王小明', 'Zoë', '$&', '$1'];
  for (let run = 0; run < 8000; run++) {
    const text = Array.from({ length: 1 + random(30) }, () => pieces[random(pieces.length)]).join('');
    const session = new Session();
    const off = ['EMAIL', 'PHONE', 'LINK', 'IP', 'CARD'].filter(() => !random(6));
    const { text: result } = session.mask(text, off, phrases);
    const back = session.restore(result).text;
    // Unless the pieces happened to write one value in two ways.
    const same = value => value.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
    if (back !== text) assert.equal(same(back), same(text), JSON.stringify(text) + ' ' + result);
    for (const phrase of ['王小明', '$&']) assert.ok(!result.includes(phrase), JSON.stringify(text));
  }
});

test('large and hostile text stays fast', () => {
  const fill = (piece, size = 150_000) => piece.repeat(Math.ceil(size / piece.length));
  const phrases = ['Priya Raman', 'Priya', 'a a', '王小明', 'C++'];
  for (const piece of ['a', 'A', 'Aa ', '1', '1 ', '4111 ', '555-', '+1', '(', '@', 'a@', 'a@b.', 'a@b.co ', ':', '1:', 'a::1', '://', 'a://', 'www.',
    'GB82 ', ' ', '\n', 'phone ', 'call me at ', '[', '[NAME 1', '\\[', '*', 'NAME 1 ', 'Priya ', '王', '\u0301', '1.1.', '123-45-', '😀']) {
    for (const text of [fill(piece), 'https://' + fill(piece), 'Priya' + fill(piece) + '@example.com']) {
      const started = performance.now();
      const session = new Session();
      const result = session.mask(text, [], phrases);
      assert.equal(session.restore(result.text).text, text);
      assert.ok(performance.now() - started < 8000, JSON.stringify(piece) + ' took too long');
    }
  }
  const mixed = Array.from({ length: 20_000 }, (_, i) =>
    `Ticket ${i}: Priya Raman <user${i}@example.com> called from 203.0.113.${i % 250} on 2024-12-28, card 4111 1111 1111 1111, see https://example.com/${i}.`).join('\n');
  const { counts } = roundTrip(mixed, phrases);
  assert.deepEqual([counts.EMAIL, counts.IP, counts.CARD, counts.LINK, counts.NAME], Array(5).fill(20_000));
});
