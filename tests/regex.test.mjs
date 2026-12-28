import assert from 'node:assert/strict';
import test from 'node:test';
import { columnNames, firstMatch, paint, parseLiteral, patternError, tokenize } from '../tools/lib/regex.ts';
import { applyEdits, Search } from '../tools/lib/regex-search.ts';
import { csvToJson } from '../tools/lib/csv-convert.ts';

function finish(work) {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
function search(text, source, flags = '', limit) {
  const result = new Search(text, source, flags, limit);
  finish(result.run());
  return result;
}
const pairs = ({ offsets, count }) => Array.from({ length: count }, (_, i) => [offsets[i * 2], offsets[i * 2 + 1]]);

test('a pasted literal splits into pattern and flags, but a path does not', () => {
  assert.deepEqual(parseLiteral('/a\\/b[/]+/gi'), { source: 'a\\/b[/]+', flags: 'i' });
  assert.deepEqual(parseLiteral(' /x/\n'), { source: 'x', flags: '' });
  for (const text of ['/v1/orders/', '/a/x', '/a/ii', '//', 'a/b/g', '/a/v', '/[/']) assert.equal(parseLiteral(text), null, text);
});

test('tokens cover the pattern and number groups as the engine does', () => {
  for (const source of ['(a)(?:b)(?<c>c)(?=(d))(?<!e)(?<=f)', '[(](\\()[)\\]]', '((a|b)*?){2,3}', 'a{b}{', '(?i:x(y))', '[]([^])',
    '\\u0041(\\k<n>)(?<n>.)', '^(?<time>\\S+) (?<level>WARN|ERROR)$', '\u{1f600}(.)', '\\']) {
    const { tokens, names } = tokenize(source);
    assert.equal(tokens.map(({ from, to }) => source.slice(from, to)).join(''), source);
    if (source !== '\\') assert.equal(names.length, new RegExp(source + '|').exec('').length - 1, source);
  }
  assert.deepEqual(tokenize('(a(?<x>b))').tokens.map(token => token.group), [1, 1, 2, 2, 2, 1]);
  assert.equal(tokenize('a)').tokens.at(-1).kind, 'bad');
});

test('columns get unique names and errors read as one sentence', () => {
  assert.deepEqual(columnNames(['', 'id', '', 'id', 'group_1']), ['group_1_2', 'id', 'group_3', 'id_2', 'group_1']);
  assert.equal(new Set(columnNames(['', 'group_1', 'group_1_2'])).size, 3);
  assert.equal(patternError('(a', 'm'), 'Check the pattern: unterminated group.');
  assert.equal(patternError('(a)', 'm'), '');
});

test('search finds every match, including empty ones and surrogate pairs', () => {
  assert.deepEqual(pairs(search('a1b22', '\\d+')), [[1, 2], [3, 5]]);
  assert.deepEqual(pairs(search('ab', '')), [[0, 0], [1, 1], [2, 2]]);
  assert.deepEqual(pairs(search('😀a', '', 'u')), [[0, 0], [2, 2], [3, 3]]);
  assert.deepEqual(pairs(search('x\ny', '^', 'm')), [[0, 0], [2, 2]]);
  const many = search('a'.repeat(5000), 'a');
  assert.equal(many.count, 5000);
  assert.equal(many.progress, 1);
  const capped = search('aaaa', 'a', '', 3);
  assert.equal(capped.count, 3);
  assert.ok(capped.capped);
  assert.equal(search('aaa', 'a', '', 3).capped, false);
  assert.equal(search('', 'a').progress, 1);
});

test('groups are read again with their surroundings intact', () => {
  const found = search('$5 €6 $7', '(?<=(\\$))(\\d)(x)?');
  assert.deepEqual([...found.spans(1, 2)], [6, 7, 7, 8, -1, -1]);
  assert.equal(finish(found.csv(',', ['sign', 'n', 'x'])).join(''), 'sign,n,x\n$,5,\n$,7,\n');
});

test('CSV quotes what it must and its headers survive the CSV tool', () => {
  const found = search('a="1,2" b="say\n" ', '(?<key>\\w)="(?<value>[^"]*)"');
  const csv = finish(found.csv(',', ['key', 'value'])).join('');
  assert.equal(csv, 'key,value\na,"1,2"\nb,"say\n"\n');
  assert.deepEqual(JSON.parse(csvToJson(csv, ',')), [{ key: 'a', value: '1,2' }, { key: 'b', value: 'say\n' }]);
  assert.equal(finish(found.csv('\t', null)).join(''), 'a\t1,2\nb\t"say\n"\n');
  assert.equal(finish(search('a b', '\\w').csv(',', ['match'])).join(''), '"match"\n"a"\n"b"\n');
  const long = finish(search('ab'.repeat(2500), '(a)(b)').csv(',', null)).join('');
  assert.equal(long, 'a,b\n'.repeat(2500));
});

test('the list keeps one line per match and can drop repeats', () => {
  const found = search('k1 k2 k1 k', 'k(\\d)?');
  assert.equal(finish(found.list(0, null)).join(''), 'k1\nk2\nk1\nk\n');
  const lines = search('a\nb', '[^]+');
  assert.equal(finish(lines.list(0, null)).join(''), 'a\\nb\n');
  const rows = finish(found.unique(1));
  assert.deepEqual([...rows], [0, 1, 3]);
  assert.equal(finish(found.list(1, rows)).join(''), '1\n2\n\n');
});

test('edits apply in old positions, and painting stays inside the window', () => {
  assert.equal(applyEdits('abcdef', [[0, 1, 'X'], [3, 5, ''], [6, 6, '!']]), 'Xbcf!');
  const found = search('ab ab', '(a)(b)(?=( )?)');
  const spans = found.spans(0, 2);
  const groups = match => spans.subarray(match * 6, match * 6 + 6);
  assert.deepEqual(paint(1, 4, 0, 2, found.offsets, groups),
    [{ from: 1, to: 2, match: 0, group: 2 }, { from: 3, to: 4, match: 1, group: 1 }]);
  assert.equal(firstMatch(found.offsets, 2, 2), 1);
  assert.equal(firstMatch(found.offsets, 2, 5), 2);
});
