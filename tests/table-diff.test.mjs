import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { detectColumnType, isNumberLike, normalizeForCompare } from '../tools/table-diff/columnTypes.ts'
import { computeDiff } from '../tools/table-diff/computeDiff.ts'
import { parseTsv } from '../tools/table-diff/parseTsv.ts'

function compare(original, updated, keys = []) {
  return computeDiff(parseTsv(original, true), parseTsv(updated, true), keys)
}

test('the static form cannot submit pasted values without JavaScript', () => {
  const html = readFileSync(new URL('../tools/table-diff.html', import.meta.url), 'utf8')
  const form = html.match(/<form\b[^>]*>.*?<\/form>/s)[0]
  assert.equal(form.match(/<textarea[^>]*spellcheck="false"/g).length, 2)
  assert.equal(form.match(/<input type="checkbox" checked/g).length, 2)
  assert.doesNotMatch(form, /\bname\s*=/i)
  assert.match(form, /<button type="submit"[^>]*disabled/)
  assert.match(form, /<noscript>/)
})

test('parses spreadsheet quotes, line breaks, tabs and uneven rows', () => {
  const grid = parseTsv('Name\tNote\t\r\n"a\tb"\t"line1\nline2"\tx\r\ny\t"say ""hi"""\r\n\r\n', true)
  assert.deepEqual(grid.headers, ['Name', 'Note', 'Column 3'])
  assert.deepEqual(grid.rows, [['a\tb', 'line1\nline2', 'x'], ['y', 'say "hi"', '']])
  assert.deepEqual(parseTsv(' \n\t ', true), { headers: [], rows: [] })
})

test('keeps the first row of headerless tables and names columns by position', () => {
  const original = parseTsv('A\t10\nB\t20', false)
  const updated = parseTsv('B\t30\nA\t10', false)
  assert.deepEqual(original.headers, ['Column 1', 'Column 2'])
  const result = computeDiff(original, updated, [])
  assert.deepEqual(result.keyColumns, ['Column 1'])
  assert.deepEqual(result.rows.map(row => row.status), ['modified', 'unchanged'])
})

test('infers numbers, dates and times across nonempty values, with text fallback', () => {
  for (const value of ['100', '1,200.50', '$1,000', '12%', '(500)', '-3.14']) {
    assert.equal(isNumberLike(value), true)
  }
  for (const value of ['abc', '2024-01-02', '']) assert.equal(isNumberLike(value), false)
  assert.equal(detectColumnType(['$1,000', '(50)', '2024']), 'number')
  assert.equal(detectColumnType(['2024-01-02', '', '1/3/2024']), 'date')
  assert.equal(detectColumnType(['2024-01-02 13:30', '1/3/2024 9:00 AM']), 'datetime')
  assert.equal(detectColumnType(['hello', '2024-01-02']), 'text')
  assert.equal(detectColumnType(['', '  ']), 'text')
  assert.equal(detectColumnType(['100', '', 'abc']), 'text')
  assert.equal(normalizeForCompare('  hi ', 'text'), 'hi')
})

test('ignores equivalent numeric and date formatting across reordered columns', () => {
  const diff = compare(
    'Date\tAmount\tChange\n1/2/2024\t1000\t(50)',
    'Amount\tChange\tDate\n$1,000.00\t-50\t2024-01-02',
  )
  assert.deepEqual(diff.keyColumns, ['Date'])
  assert.equal(diff.summary.unchanged, 1)
})

test('preserves updated order and records both sides of only the changed cells', () => {
  const diff = compare(
    'Id\tName\tAmount\n1\tAlpha\t100\n2\tBeta\t200\n3\tGamma\t300',
    'Id\tName\tAmount\n2\tBeta\t250\n1\tAlpha\t100\n4\tDelta\t400',
  )
  assert.deepEqual(diff.summary, { added: 1, removed: 1, modified: 1, unchanged: 1 })
  assert.deepEqual(diff.rows.map(row => [row.key, row.status]), [
    ['2', 'modified'], ['1', 'unchanged'], ['4', 'added'], ['3', 'removed'],
  ])
  assert.deepEqual(diff.rows[0].cells.Name, { display: 'Beta', changed: false })
  assert.deepEqual(diff.rows[0].cells.Amount, { display: '250', changed: true, oldValue: '200', newValue: '250' })
})

test('warns about duplicate keys and pairs in order until a composite key disambiguates them', () => {
  const first = 'First\tLast\tRole\nJane\tDoe\tAdmin\nJohn\tDoe\tViewer'
  const second = 'First\tLast\tRole\nJohn\tDoe\tViewer\nJane\tDoe\tEditor'
  const duplicates = compare(first, second, ['Last'])
  assert.match(duplicates.warnings.join(' '), /Duplicate key/i)
  assert.equal(duplicates.summary.modified, 2)
  const composite = compare(first, second, ['First', 'Last'])
  assert.deepEqual(composite.keyColumns, ['First', 'Last'])
  assert.deepEqual(composite.warnings, [])
  assert.deepEqual(composite.rows.map(row => row.status), ['unchanged', 'modified'])
})

test('compares common headers and preserves unmatched columns and special names', () => {
  const diff = compare('Id\t__proto__\tconstructor\n1\tOld\tA', 'Id\t__proto__\tNew\n1\tNew\tB')
  assert.deepEqual(diff.columns.map(col => col.name), ['Id', '__proto__', 'constructor', 'New'])
  assert.match(diff.warnings.join(' '), /Column headers differ/i)
  assert.equal(diff.rows[0].cells.__proto__.changed, true)
  assert.equal(diff.rows[0].cells.constructor.display, 'A')
  assert.equal(diff.rows[0].cells.New.changed, false)
})

test('handles empty tables and unrelated headers explicitly', () => {
  assert.match(compare('', '').warnings.join(' '), /both tables/i)
  assert.equal(compare('', 'Id\n1').summary.added, 1)
  assert.equal(compare('Id\n1', '').summary.removed, 1)
  const unrelated = compare('A\tB\n1\t2', 'C\tD\n3\t4')
  assert.deepEqual(unrelated.rows, [])
  assert.match(unrelated.warnings.join(' '), /no common columns/i)
})
