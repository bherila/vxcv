import assert from 'node:assert/strict';
import test from 'node:test';
import write from 'write-excel-file/universal-single-thread';
import { combine, exportTable, importFiles, select } from '../tools/lib/spreadsheet.ts';

const file = (name, value) => new File([value], name);
const query = { filter: '', sort: '', descending: false, column: '', unique: false };

test('match reordered headings, preserve blank cells, add columns and deduplicate after filtering', async () => {
  const inputs = await importFiles([
    file('one.csv', 'id,name\n009,Ada\n003,"Raman, Priya"\n'),
    file('two.tsv', 'name\tid\tregion\nAda\t009\t\nMaya\t001\tSouth'),
  ]);
  const table = combine(inputs, true);
  assert.deepEqual(table.columns, ['id', 'name', 'region']);
  const result = select(table, { ...query, column: 'name', filter: 'A', unique: true, sort: 'id' });
  assert.deepEqual(result.rows, [['001', 'Maya', 'South'], ['003', 'Raman, Priya', ''], ['009', 'Ada', '']]);
  assert.equal(result.removed, 1);
  assert.equal(table.rows.length, 4);
  assert.deepEqual(combine(inputs, false).rows[3], ['name', 'id', 'region']);
});

test('columns remain distinct for blank, duplicate and reserved headings', async () => {
  const sheet = { data: [['', 'Column 1', 'x', 'x', 'x (2)', '__proto__'], ['a', 'b', 'c', 'd', 'e', 'f']] };
  const table = combine([sheet], true);
  const result = await exportTable(table, 'json');
  assert.deepEqual(Object.values(JSON.parse(await result.text())[0]), sheet.data[1]);
});

test('saved formula values are read as text and exports do not create formulas', async () => {
  const bytes = await write([
    { sheet: 'One', data: [['formula', 'id'], [{ formula: '1+1', value: 2 }, '001']] },
    { sheet: 'Two', data: [['formula', 'id'], ['=1+1', '002']] },
  ]).toArrayBuffer();
  const sheets = await importFiles([file('book.xlsx', bytes)]);
  assert.equal(sheets.length, 2);
  assert.ok(sheets[0].formulas);
  const table = combine(sheets, true);
  assert.deepEqual(table.rows, [['2', '001'], ['=1+1', '002']]);
  const [reopened] = await importFiles([file('result.xlsx', await exportTable(table, 'xlsx'))]);
  assert.deepEqual(reopened.data, [table.columns, ...table.rows]);
  assert.ok(!reopened.formulas);
  assert.match(await (await exportTable(table, 'csv')).text(), /'=1\+1/);
});

test('reject malformed or oversized tables', async () => {
  for (const item of [file('a.csv', 'a,b\n"unclosed'), file('a.unknown', 'abc'), file('a.tsv', '\t'.repeat(201))]) {
    await assert.rejects(importFiles([item]));
  }
  assert.throws(() => combine([{ data: [['a'], ...Array(1500).fill(['x'])] }, { data: [Array(190).fill('y')] }], true));
});
