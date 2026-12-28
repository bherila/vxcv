import assert from 'node:assert/strict';
import test from 'node:test';
import { decode, lineBreak, toDoc } from '../tools/lib/text-chunks.ts';
import { maxLength, measure, run, TooLong } from '../tools/lib/text-steps.ts';

const steps = (...list) => list.map(step => typeof step === 'string' ? { kind: step } : step);
const text = (input, ...list) => run(input, steps(...list)).text;
const notes = (input, ...list) => run(input, steps(...list)).effects.map(effect => effect.note);
const replace = (find, replacement, options) => ({ kind: 'replace', find, replacement, matchCase: true, regex: false, ...options });
const column = (separator, number) => ({ kind: 'column', separator, column: String(number) });
const sort = { kind: 'sort', order: 'up' };
const all = steps('trim', 'collapse', 'empty', 'reverse', 'upper', 'lower', 'capitalize', { kind: 'unique', ignoreCase: true }, sort,
  replace('a', 'b'), replace('a', 'b', { matchCase: false }), replace('(.)', '$1', { regex: true }), column(',', 1), column('x', 1),
  { kind: 'affix', before: '<', after: '>' }, { kind: 'number', after: '. ' }, { kind: 'join', separator: ', ' }, { kind: 'split', separator: ',' });

test('steps run in order and say what they changed', () => {
  const input = '  Oslo, Norway\nlisbon, Portugal\nOslo, Norway\n\nKyoto, Japan \nLima, Peru\nlisbon, Portugal\nAccra, Ghana';
  const { text, effects } = run(input, steps('trim', 'empty', { kind: 'unique', ignoreCase: false }, 'capitalize', sort));
  assert.equal(text, 'Accra, Ghana\nKyoto, Japan\nLima, Peru\nLisbon, Portugal\nOslo, Norway');
  assert.deepEqual(effects.map(effect => effect.note),
    ['2 lines changed', '1 line removed', '2 lines removed', '1 line changed', '5 lines moved']);
  assert.deepEqual(notes('a\nb', 'trim', 'reverse', sort), ['No change', '2 lines moved', '2 lines moved']);
  assert.equal(run(input, []).text, input);
});

test('a final newline and an empty text stay as they were', () => {
  for (const step of all) {
    assert.equal(run('', [step]).text, '', step.kind);
    if (step.kind === 'split') continue;
    assert.ok(!run('b, c\na', [step]).text.endsWith('\n'), step.kind);
    assert.match(run('b, c\na\n', [step]).text, /[^\n]\n$/, step.kind);
  }
  assert.equal(text('\n\n', 'empty'), '');
  assert.equal(text('\n', 'trim'), '\n');
  assert.equal(text('a\n\n', 'empty'), 'a\n');
  assert.equal(text('a\n\n', 'reverse'), '\na\n');
  assert.equal(text(' \n\t\n\u00a0\na', 'empty'), 'a');
});

test('spaces are trimmed and collapsed without touching tabs between cells', () => {
  assert.equal(text('\ufeff a  b\u00a0\u00a0c\t\td \u3000', 'collapse'), '\ufeff a b c\t\td ');
  assert.equal(text('\ufeff\t a  b\u00a0\u3000', 'trim'), 'a  b');
});

test('duplicates compare accents and case as people read them', () => {
  const unique = ignoreCase => ({ kind: 'unique', ignoreCase });
  assert.equal(text('é\ne\u0301\nE\u0301\ne', unique(false)), 'é\nE\u0301\ne');
  assert.equal(text('é\nE\u0301\ne', unique(true)), 'é\ne');
  assert.equal(text('Straße\nSTRASSE\nΟΔΟΣ\nοδος\nοδοσ', unique(true)), 'Straße\nΟΔΟΣ');
  assert.equal(text('a\nA\na ', unique(false)), 'a\nA\na ');
  assert.equal(text('__proto__\nconstructor\n__proto__', unique(false)), '__proto__\nconstructor');
});

test('sorting reads numbers inside text and is stable', () => {
  assert.equal(text('item 10\nItem 2\nitem 1\n\nitem 2', sort), '\nitem 1\nitem 2\nItem 2\nitem 10');
  assert.equal(text('z\né\ne\nf\nE', sort), 'e\nE\né\nf\nz');
  // These compare as equal, so they keep their order both ways.
  assert.equal(text('01\n1\n001\n2', sort), '01\n1\n001\n2');
  assert.equal(text('01\n1\n001\n2', { kind: 'sort', order: 'down' }), '2\n01\n1\n001');
  assert.equal(text('9007199254740993\n9007199254740992', sort), '9007199254740992\n9007199254740993');
});

test('case follows Unicode rules', () => {
  assert.equal(text('straße ǆ ﬁ', 'upper'), 'STRASSE Ǆ FI');
  assert.equal(text('ΟΔΟΣ ÀÉ', 'lower'), 'οδος àé');
  assert.equal(text('don’t o\'neill jean-luc "quoted" (in) élan ñu', 'capitalize'), 'Don’t O\'neill Jean-Luc "Quoted" (In) Élan Ñu');
  assert.equal(text('ada@example.com 3rd snake_case McKay a.b', 'capitalize'), 'Ada@example.com 3rd Snake_case McKay A.b');
  assert.equal(text('ﬁve e\u0301te\u0301 ქართული 😀a', 'capitalize'), 'Five E\u0301te\u0301 ქართული 😀A');
  assert.equal(text('-'.repeat(200_000) + 'a', 'capitalize').at(-1), 'A');
});

test('plain replacement takes every character literally', () => {
  assert.equal(text('a.b a+b', replace('.', '$&$1$$')), 'a$&$1$$b a+b');
  assert.equal(text('A.a.', replace('a.', '$&\\n', { matchCase: false })), '$&\\n$&\\n');
  for (const char of '\\^$.*+?()[]{}|/-,#&~ ') {
    assert.equal(text('x' + char + 'x', replace(char, 'y', { matchCase: false })), 'xyx', char);
  }
  assert.equal(text('ÉCOLE école', replace('é', 'e', { matchCase: false })), 'eCOLE ecole');
  assert.deepEqual(run('abc', [replace('', 'x')]), { text: 'abc', effects: [{ note: 'Skipped. Enter text to find.', skipped: true }] });
  assert.deepEqual(run('abc', [replace('', 'x', { regex: true })]).text, 'abc');
});

test('a pattern works on each line and can add groups and line breaks', () => {
  const regex = options => ({ regex: true, ...options });
  assert.equal(text('a=1\nb=2\n', replace('^(\\w)=(?<value>\\d)$', '$<value>=$1', regex())), '1=a\n2=b\n');
  assert.equal(text('a,b\nc', replace(',', '\\n', regex()), { kind: 'number', after: ' ' }), '1 a\n2 b\n3 c');
  assert.equal(text('a', replace('a', '\\t\\\\n$$', regex())), '\t\\n$');
  assert.equal(text('Ab', replace('a', 'x', regex({ matchCase: false }))), 'xb');
  assert.equal(text('😀b', replace('.', 'x', regex())), 'xx');
  assert.equal(text('Élan', replace('\\p{L}', 'x', regex())), 'xxxx');
  // Only valid without Unicode mode.
  assert.equal(text('a_b', replace('\\_', '-', regex())), 'a-b');
  assert.equal(text('ab\n', replace('$', '!', regex())), 'ab!\n');
  assert.equal(text('ab', replace('', '-', regex())), 'ab');
  assert.equal(text('ab', replace('(?:)', '-', regex())), '-a-b-');
  const { text: same, effects: [effect] } = run('ab', [replace('(a', 'x', regex())]);
  assert.equal(same, 'ab');
  assert.deepEqual(effect, { note: 'Skipped. Check the pattern: unterminated group.', skipped: true });
});

test('a column can sit inside quotes', () => {
  assert.equal(text('id,name\n1,"Reyes, Ana"\n2,"say ""hi"""\n3, plain ', column(',', 2)), 'name\nReyes, Ana\nsay "hi"\nplain');
  assert.equal(text('1;"a;b";c\n2;d;e\n', column(';', 2)), 'a;b\nd\n');
  assert.equal(text('1\t"a\tb"\n\n2\tc', column('\t', 2)), 'a\tb\n\nc');
  assert.equal(text('1,"a\nb",x\n2,c,y\n', column(',', 3)), 'x\ny\n');
  assert.equal(text('1,"a\nb",x\n2,c,y\n', column(',', 2)), 'a b\nc\n');
  // A stray quote must not swallow the lines after it.
  assert.equal(text('1,"a\n2,b\n3,"c,d"\n4,5" pipe', column(',', 2)), '"a\nb\nc,d\n5" pipe');
  assert.equal(text('"a|b"|c', column('|', 2)), 'b"');
  assert.equal(text('a, b, c', column(', ', 3)), 'c');
  assert.equal(text('a,b\nc', column(',', 2)), 'b\n');
  for (const number of ['0', '', '1.5', '-1', 'x']) assert.match(notes('a,b', column(',', number))[0], /^Skipped\. Enter a column/);
  assert.deepEqual([text('a,b', column(',', 3)), ...notes('a,b', column(',', 3))], ['a,b', 'Skipped. No line has column 3.']);
  assert.match(notes('a,b', column('', 1))[0], /^Skipped\. Enter a separator/);
});

test('lines can be numbered, wrapped, joined and split', () => {
  assert.equal(text('a\n\nb\n', { kind: 'number', after: '. ' }), '1. a\n2. \n3. b\n');
  assert.equal(text('a\nb', { kind: 'affix', before: '$&', after: '' }), '$&a\n$&b');
  assert.equal(text('a\nb\n', { kind: 'join', separator: '$&' }), 'a$&b\n');
  assert.equal(text('a\nb', { kind: 'join', separator: '' }), 'ab');
  assert.equal(text('a|b||c\n', { kind: 'split', separator: '|' }), 'a\nb\n\nc\n');
  assert.deepEqual(notes('a|b\nc', { kind: 'split', separator: '|' }, { kind: 'join', separator: ',' }, { kind: 'join', separator: ',' }),
    ['1 line added', '3 lines joined', 'No change']);
  assert.match(notes('a', { kind: 'split', separator: '' })[0], /^Skipped/);
});

test('counts follow lines, words and visible characters', () => {
  assert.deepEqual(measure(''), { lines: 0, words: 0, characters: 0 });
  assert.deepEqual(measure('a b\n'), { lines: 1, words: 2, characters: 4 });
  assert.deepEqual(measure(' é\u00a0b\u3000😀\n\n'), { lines: 2, words: 3, characters: 8 });
  assert.equal(measure('\ud83d\ude00\ud83d').characters, 2);
});

test('files load with their encoding and kind of line break', async () => {
  assert.deepEqual(['a\r\nb\n', 'a\rb', 'a\nb\r\n', 'a', ''].map(lineBreak), ['\r\n', '\r', '\n', '\n', '\n']);
  assert.equal((await toDoc('a\r\nb\rc\n\r\n')).toString(), 'a\nb\nc\n\n');
  // The pieces of a long text can end inside a line, a line break or an emoji.
  for (const text of ['a'.repeat(1_999_999) + '\r\nb\r\nc', 'a'.repeat(1_999_999) + '😀\nb', 'ab\r\n'.repeat(1_100_000)]) {
    assert.ok((await toDoc(text)).toString() === text.replaceAll('\r\n', '\n'));
  }
  const bytes = (...values) => Uint8Array.from(values);
  assert.equal(decode(bytes(0xef, 0xbb, 0xbf, 0xc3, 0xa9)), 'é');
  assert.equal(decode(bytes(0xff, 0xfe, 0xe9, 0)), 'é');
  assert.equal(decode(bytes(0xfe, 0xff, 0, 0xe9)), 'é');
  assert.throws(() => decode(bytes(0x63, 0xe9, 0x65)));
});

test('a long list finishes and a runaway result stops', () => {
  const lines = Array.from({ length: 300_000 }, (_, i) => 'row ' + (i * 7919 % 300_000) + ',"x"').join('\n');
  let reports = 0;
  const { text: result } = run(lines, steps('trim', column(',', 1), { kind: 'unique', ignoreCase: true }, sort), () => { reports++; });
  assert.ok(result.startsWith('row 0\nrow 1\nrow 2\n') && result.endsWith('\nrow 299999'));
  assert.ok(reports > 900_000);
  const long = { kind: 'affix', before: 'x'.repeat(1000), after: '' };
  assert.throws(() => run('a\n'.repeat(maxLength / 1000), [long]), TooLong);
  assert.throws(() => run('a\n'.repeat(maxLength / 1000), [{ kind: 'join', separator: 'x'.repeat(1000) }]), TooLong);
  assert.equal(text('a'.repeat(5_000_000), 'upper').length, 5_000_000);
});
