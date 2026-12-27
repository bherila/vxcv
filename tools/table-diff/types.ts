export type ColumnType = 'text' | 'number' | 'date' | 'datetime'

export interface ParsedTable {
  /** Column headers (synthesized as "Column N" when the source has no header row). */
  headers: string[]
  /** Body rows, each already padded/truncated to `headers.length` cells. */
  rows: string[][]
}

export interface ColumnMeta {
  name: string
  type: ColumnType
  /** True when the column exists in both pasted tables (eligible as a key / diffable). */
  common: boolean
}

export type DiffStatus = 'added' | 'removed' | 'modified' | 'unchanged'

export interface DiffCell {
  /** Value shown in the table (new value for matched rows, otherwise the only available side). */
  display: string
  /** True only for matched rows where this common column's value changed. */
  changed: boolean
  /** Original (table 1) value — present on changed cells. */
  oldValue?: string
  /** New (table 2) value — present on changed cells. */
  newValue?: string
}

export interface DiffRow {
  key: string
  status: DiffStatus
  /** Keyed by column name; every display column is present. */
  cells: Record<string, DiffCell>
}

export interface DiffResult {
  columns: ColumnMeta[]
  /** Column names selected as the composite comparison key. */
  keyColumns: string[]
  rows: DiffRow[]
  summary: {
    added: number
    removed: number
    modified: number
    unchanged: number
  }
  warnings: string[]
}
