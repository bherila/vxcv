import { detectColumnType, normalizeForCompare } from './columnTypes.ts'
import { MAX_CELLS } from './parseTsv.ts'
import type { ColumnMeta, DiffCell, DiffResult, DiffRow, DiffStatus, ParsedTable } from './types.ts'

interface RowRecord {
  cells: Record<string, string>
}

function toRecords(table: ParsedTable): RowRecord[] {
  return table.rows.map((row) => {
    const cells: Record<string, string> = Object.create(null)
    table.headers.forEach((header, i) => {
      cells[header] = row[i] ?? ''
    })
    return { cells }
  })
}

function buildColumns(table1: ParsedTable, table2: ParsedTable): ColumnMeta[] {
  const set2 = new Set(table2.headers)
  const set1 = new Set(table1.headers)
  // Union, preserving table-1 order then any table-2-only columns.
  const ordered = [...table1.headers]
  for (const h of table2.headers) {
    if (!set1.has(h)) {
      ordered.push(h)
    }
  }
  const records1 = toRecords(table1)
  const records2 = toRecords(table2)
  return ordered.map((name) => {
    const values: string[] = []
    for (const r of [...records1, ...records2]) {
      const value = r.cells[name]
      if (value !== undefined) {
        values.push(value)
      }
    }
    return { name, type: detectColumnType(values), common: set1.has(name) && set2.has(name) }
  })
}

function keyOf(record: RowRecord, keyColumns: string[], columns: ColumnMeta[]): string {
  const typeOf = (name: string) => columns.find((c) => c.name === name)?.type ?? 'text'
  return keyColumns
    .map((name) => normalizeForCompare(record.cells[name] ?? '', typeOf(name)))
    .join('\u0000')
}

/**
 * Group records by composite key, preserving first-seen order. Duplicate keys
 * are kept as ordered buckets so repeated keys pair up positionally during diff.
 */
function groupByKey(
  records: RowRecord[],
  keyColumns: string[],
  columns: ColumnMeta[],
): { order: string[]; buckets: Map<string, RowRecord[]> } {
  const buckets = new Map<string, RowRecord[]>()
  const order: string[] = []
  for (const record of records) {
    const key = keyOf(record, keyColumns, columns)
    const bucket = buckets.get(key)
    if (bucket) {
      bucket.push(record)
    } else {
      buckets.set(key, [record])
      order.push(key)
    }
  }
  return { order, buckets }
}

function displayValue(record: RowRecord, columnName: string): string {
  return record.cells[columnName] ?? ''
}

function makeRow(
  key: string,
  status: DiffStatus,
  columns: ColumnMeta[],
  oldRec: RowRecord | undefined,
  newRec: RowRecord | undefined,
): DiffRow {
  const cells: Record<string, DiffCell> = Object.create(null)
  for (const col of columns) {
    if (status === 'added') {
      cells[col.name] = { display: displayValue(newRec!, col.name), changed: false }
      continue
    }
    if (status === 'removed') {
      cells[col.name] = { display: displayValue(oldRec!, col.name), changed: false }
      continue
    }
    // matched (modified / unchanged): prefer new value, fall back to old for table-1-only columns
    const oldVal = oldRec ? displayValue(oldRec, col.name) : ''
    const newVal = newRec ? displayValue(newRec, col.name) : ''
    const hasNew = newRec ? col.name in newRec.cells : false
    const changed =
      col.common &&
      normalizeForCompare(oldVal, col.type) !== normalizeForCompare(newVal, col.type)
    cells[col.name] = changed
      ? { display: hasNew ? newVal : oldVal, changed: true, oldValue: oldVal, newValue: newVal }
      : { display: hasNew ? newVal : oldVal, changed: false }
  }
  return { key, status, cells }
}

/**
 * Diff table 2 against table 1 using the selected composite key columns.
 * Returns per-row status (added / removed / modified / unchanged), per-cell
 * change flags for common columns, reconciled column metadata, and warnings for
 * empty input, missing common columns, header mismatches, and duplicate keys.
 */
export function computeDiff(
  table1: ParsedTable,
  table2: ParsedTable,
  selectedKeys: string[],
): DiffResult {
  // Normalization also fills blank headers, which can collide with supplied names.
  const invalid = (message: string): DiffResult => ({
    columns: [], keyColumns: [], rows: [], warnings: [message],
    summary: { added: 0, removed: 0, modified: 0, unchanged: 0 },
  })
  for (const [index, table] of [table1, table2].entries()) {
    const names = new Set<string>()
    for (const name of table.headers) {
      if (names.has(name)) {
        return invalid(`Table ${index + 1} has a duplicate column “${name}”. Give each column a unique header or turn off headers.`)
      }
      names.add(name)
    }
  }

  // A wide table and a tall table can fit individually but exceed the limit
  // when displaying every column from both tables on every result row.
  const width = new Set([...table1.headers, ...table2.headers]).size
  if (width * (table1.rows.length + table2.rows.length) > 2 * MAX_CELLS) {
    return invalid('The comparison is too large. Paste fewer rows or remove unneeded columns.')
  }

  const columns = buildColumns(table1, table2)
  const commonColumns = columns.filter((c) => c.common).map((c) => c.name)
  const warnings: string[] = []

  const empty1 = table1.headers.length === 0
  const empty2 = table2.headers.length === 0
  if (empty1 && empty2) {
    warnings.push('Paste data into both tables to see a comparison.')
  } else if (empty1) {
    warnings.push('Table 1 is empty — every row in Table 2 will show as added.')
  } else if (empty2) {
    warnings.push('Table 2 is empty — every row in Table 1 will show as removed.')
  }

  if (!empty1 && !empty2 && commonColumns.length === 0) {
    warnings.push('Tables share no common columns — there is nothing to match on.')
  }

  // Header mismatch reporting.
  const only1 = table1.headers.filter((h) => !table2.headers.includes(h))
  const only2 = table2.headers.filter((h) => !table1.headers.includes(h))
  if (!empty1 && !empty2 && (only1.length > 0 || only2.length > 0)) {
    const parts: string[] = []
    if (only1.length > 0) {
      parts.push(`only in Table 1: ${only1.join(', ')}`)
    }
    if (only2.length > 0) {
      parts.push(`only in Table 2: ${only2.join(', ')}`)
    }
    warnings.push(`Column headers differ (${parts.join('; ')}).`)
  }

  // Single-empty-table fast paths: there is nothing to match on, so every row in
  // the non-empty table is purely added (Table 1 empty) or removed (Table 2 empty).
  if (empty1 !== empty2) {
    const status: DiffStatus = empty1 ? 'added' : 'removed'
    const source = empty1 ? table2 : table1
    const rows = toRecords(source).map((rec, i) =>
      makeRow(
        String(i),
        status,
        columns,
        status === 'removed' ? rec : undefined,
        status === 'added' ? rec : undefined,
      ),
    )
    return {
      columns,
      keyColumns: columns[0] ? [columns[0].name] : [],
      rows,
      summary: {
        added: status === 'added' ? rows.length : 0,
        removed: status === 'removed' ? rows.length : 0,
        modified: 0,
        unchanged: 0,
      },
      warnings,
    }
  }

  // Resolve effective key columns: keep selected keys that are common; otherwise
  // fall back to the first common column.
  let keyColumns = selectedKeys.filter((k) => commonColumns.includes(k))
  if (keyColumns.length === 0 && commonColumns[0] !== undefined) {
    keyColumns = [commonColumns[0]]
  }

  if (commonColumns.length === 0) {
    return {
      columns,
      keyColumns,
      rows: [],
      summary: { added: 0, removed: 0, modified: 0, unchanged: 0 },
      warnings,
    }
  }

  const records1 = toRecords(table1)
  const records2 = toRecords(table2)
  const g1 = groupByKey(records1, keyColumns, columns)
  const g2 = groupByKey(records2, keyColumns, columns)

  const duplicateKeys = [...g1.buckets, ...g2.buckets].some(([, bucket]) => bucket.length > 1)
  if (duplicateKeys) {
    warnings.push('Duplicate key values detected — rows with the same key are paired in order.')
  }

  const rows: DiffRow[] = []
  const summary = { added: 0, removed: 0, modified: 0, unchanged: 0 }

  // Iterate table-2 keys first (added / matched), then table-1-only keys (removed).
  const seen = new Set<string>()
  const processKey = (key: string): void => {
    if (seen.has(key)) {
      return
    }
    seen.add(key)
    const bucket1 = g1.buckets.get(key) ?? []
    const bucket2 = g2.buckets.get(key) ?? []
    const count = Math.max(bucket1.length, bucket2.length)
    for (let i = 0; i < count; i++) {
      const oldRec = bucket1[i]
      const newRec = bucket2[i]
      if (oldRec && newRec) {
        const row = makeRow(key, 'modified', columns, oldRec, newRec)
        const isModified = Object.values(row.cells).some((c) => c.changed)
        row.status = isModified ? 'modified' : 'unchanged'
        rows.push(row)
        summary[row.status]++
      } else if (newRec) {
        rows.push(makeRow(key, 'added', columns, undefined, newRec))
        summary.added++
      } else if (oldRec) {
        rows.push(makeRow(key, 'removed', columns, oldRec, undefined))
        summary.removed++
      }
    }
  }

  for (const key of g2.order) {
    processKey(key)
  }
  for (const key of g1.order) {
    processKey(key)
  }

  return { columns, keyColumns, rows, summary, warnings }
}
