import assert from 'node:assert/strict';
import test from 'node:test';
import { formatJson } from '../tools/lib/json-format.ts';
import { csvToJson, jsonToCsv } from '../tools/lib/csv-convert.ts';
import { compareLines } from '../tools/lib/compare.ts';
import { encodeText, decodeText } from '../tools/lib/encoding.ts';
import { instant } from '../tools/lib/instant.ts';
import { uuids } from '../tools/lib/uuids.ts';
import { countText } from '../tools/lib/token-count.ts';

test('format and minify change only JSON whitespace', () => {
  const raw = '{"id":9007199254740993,"id":1.20e+03,"text":"\\\" [a, b] ","items":[{},[]]}';
  const pretty = formatJson(raw, '  ');
  assert.match(pretty, /\n  "id": 9007199254740993,/);
  assert.match(pretty, /\n    \{\},\n    \[\]\n  \]/);
  assert.equal(formatJson(pretty, ''), raw);
  assert.equal(formatJson(' "  " ', '    '), '"  "');
  assert.throws(() => formatJson('{"a":}', '  '), SyntaxError);
});

test('CSV round trip retains quotes, newlines, leading zeros and special column names', () => {
  const csv = 'id,title,__proto__\n001,"A, ""B""\nC",x\n002,,y';
  const output = csvToJson(csv + '\n', ',');
  const rows = JSON.parse(output);
  assert.equal(rows[0].id, '001');
  assert.equal(rows[0].title, 'A, "B"\nC');
  assert.equal(rows[0].__proto__, 'x');
  assert.equal(rows[1].title, '');
  assert.equal(jsonToCsv(output, ','), csv);
  assert.deepEqual(JSON.parse(csvToJson('key\n""\n', ',')), [{ key: '' }]);
});

test('CSV export unions columns and leaves missing and null cells empty', () => {
  const source = '[{"a":true,"b":"α"},{"b":null,"c":0}]';
  assert.equal(jsonToCsv(source, '\t'), 'a\tb\tc\ntrue\tα\t\n\t\t0');
  assert.deepEqual(JSON.parse(csvToJson('a;b\r\n1;2\r\n', ';')), [{ a: '1', b: '2' }]);
});

test('CSV conversion rejects ambiguous headers, bad records and unsafe integers', () => {
  assert.throws(() => csvToJson('a,a\n1,2', ','), /unique/);
  assert.throws(() => csvToJson('a,b\n1', ','), /Row 2/);
  assert.throws(() => csvToJson('a,b\n1,"oops', ','), /quote/i);
  assert.throws(() => jsonToCsv('[{"a":{"b":0}}]', ','), /Flatten/);
  assert.throws(() => jsonToCsv('[{"a":9007199254740993}]', ','), /Quote/);
  assert.throws(() => jsonToCsv('{}', ','), /array/);
});

test('line changes carry signs and preserve a missing final newline', () => {
  const diff = compareLines('a\nx\n', 'a\n<main>', false);
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 1);
  assert.deepEqual(diff.parts.map(part => part.tag), ['span', 'del', 'ins']);
  assert.equal(diff.parts.map(part => part.text).join(''), '  a\n- x\n+ <main>\n\\ No newline at end\n');
  assert.equal(compareLines(' a ', 'a', true).added, 0);
  assert.equal(compareLines('a', 'a\n', false).removed, 1);
});

test('Base64, unpadded Base64url and percent escapes round trip UTF-8', () => {
  const text = '\uFEFF😀 café / + %\n'.repeat(500);
  for (const mode of ['base64', 'base64url', 'url']) {
    assert.equal(decodeText(encodeText(text, mode), mode), text);
  }
  assert.equal(encodeText('hello', 'base64'), 'aGVsbG8=');
  assert.equal(encodeText('😀', 'base64url'), '8J-YgA');
  assert.equal(encodeText(' +/?', 'url'), '%20%2B%2F%3F');
  assert.equal(decodeText('a+b', 'url'), 'a+b');
  assert.throws(() => decodeText('/w==', 'base64'), /UTF-8/);
  assert.throws(() => decodeText('abc!', 'base64'), /alphabet/);
  assert.throws(() => decodeText('%3Z', 'url'), /percent/);
});

test('dates are deterministic around the epoch and across UTC offsets', () => {
  assert.equal(instant('0', 'seconds').toISOString(), '1970-01-01T00:00:00.000Z');
  assert.equal(instant('-0.001', 'seconds').getTime(), -1);
  assert.equal(instant('1.001', 'seconds').getTime(), 1001);
  assert.equal(instant('1001', 'milliseconds').getTime(), 1001);
  assert.equal(instant('2024-02-29', 'iso').toISOString(), '2024-02-29T00:00:00.000Z');
  assert.equal(instant('1970-01-01T05:30:00+05:30', 'iso').getTime(), 0);
  const extended = instant('253402300800', 'seconds');
  assert.equal(instant(extended.toISOString(), 'iso').getTime(), extended.getTime());
  assert.throws(() => instant('2023-02-29', 'iso'), /valid/);
  assert.throws(() => instant('2024-01-01T05:30', 'iso'), /offset/);
  assert.throws(() => instant('1.23', 'milliseconds'), /whole/);
  assert.throws(() => instant('', 'seconds'), /seconds/);
});

test('UUIDs use version 4, one per line, with bounded integer counts', () => {
  const ids = uuids(5).split('\n');
  assert.equal(new Set(ids).size, 5);
  for (const id of ids) assert.match(id, /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/);
  for (const bad of [0, 1.5, 1001, NaN]) assert.throws(() => uuids(bad), /whole/);
});

test('token counts depend on the encoding and treat special markers as text', async () => {
  assert.equal(await countText('お誕生日おめでとう', 'o200k_base'), 8);
  assert.equal(await countText('お誕生日おめでとう', 'cl100k_base'), 9);
  assert.equal(await countText('<|endoftext|>', 'o200k_base'), 7);
  assert.equal(await countText('Hello, world!', 'cl100k_base'), 4);
  assert.equal(await countText('', 'o200k_base'), 0);
});
