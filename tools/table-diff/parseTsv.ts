import type { ParsedTable } from './types.ts'

export const MAX_CELLS = 100_000
const MAX_COLUMNS = 1_000

export class TableSizeError extends Error {
  constructor() {
    super('Table too large. Paste up to 1,000 columns and 100,000 cells, including blank cells.')
  }
}

/**
 * Parse tab-separated text as copied from Excel / Google Sheets into a grid of
 * raw string cells. Handles Excel's quoting rules: a cell containing a tab,
 * newline, or double-quote is wrapped in double-quotes with embedded quotes
 * doubled (`""`). Bare quotes in unquoted cells are kept verbatim.
 */
function parseGrid(text: string): string[][] {
  const rows: string[][] = []
  let width = 0
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let started = false

  const pushField = (): void => {
    if (row.length >= MAX_COLUMNS) throw new TableSizeError()
    row.push(field)
    field = ''
  }
  const pushRow = (): void => {
    pushField()
    if (row.some(cell => cell.trim() !== '')) {
      // A single long row sets the padded width of every previous row.
      width = Math.max(width, row.length)
      if (width * (rows.length + 1) > MAX_CELLS) throw new TableSizeError()
      rows.push(row)
    }
    row = []
    started = false
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    started = true

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }

    if (ch === '"' && field === '') {
      inQuotes = true
      continue
    }
    if (ch === '\t') {
      pushField()
      continue
    }
    if (ch === '\r') {
      // Normalize CRLF / CR — consume the LF if present and end the row.
      if (text[i + 1] === '\n') {
        i++
      }
      pushRow()
      continue
    }
    if (ch === '\n') {
      pushRow()
      continue
    }
    field += ch
  }

  // Flush trailing field/row unless the input ended exactly on a row break.
  if (started || field !== '' || row.length > 0) {
    pushRow()
  }

  return rows
}

function syntheticHeaders(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `Column ${i + 1}`)
}

/**
 * Parse pasted TSV into a {@link ParsedTable}. When `firstRowIsHeader` is false
 * synthetic "Column N" headers are generated so
 * downstream diffing always has a stable column set. Rows are normalized to the
 * header width by padding short rows with empty cells and dropping fully-empty
 * rows.
 */
export function parseTsv(text: string, firstRowIsHeader: boolean): ParsedTable {
  const grid = parseGrid(text)

  if (grid.length === 0) {
    return { headers: [], rows: [] }
  }

  const width = grid.reduce((max, cells) => Math.max(max, cells.length), 0)
  const normalize = (cells: string[]): string[] => {
    const out = cells.slice(0, width)
    while (out.length < width) {
      out.push('')
    }
    return out
  }

  if (firstRowIsHeader) {
    const rawHeaders = normalize(grid[0] ?? [])
    const headers = rawHeaders.map((h, i) => (h.trim() === '' ? `Column ${i + 1}` : h.trim()))
    return { headers, rows: grid.slice(1).map(normalize) }
  }

  return { headers: syntheticHeaders(width), rows: grid.map(normalize) }
}
