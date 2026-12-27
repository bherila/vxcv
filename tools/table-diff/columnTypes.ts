import currency from 'currency.js'
import { isValid, parse } from 'date-fns'

import type { ColumnType } from './types.ts'

const DATETIME_FORMATS = [
  'yyyy-MM-dd HH:mm:ss',
  "yyyy-MM-dd'T'HH:mm:ss",
  'yyyy-MM-dd HH:mm',
  "yyyy-MM-dd'T'HH:mm",
  'M/d/yyyy h:mm:ss a',
  'M/d/yyyy h:mm a',
  'M/d/yyyy H:mm',
  'MM/dd/yyyy hh:mm a',
] as const

const DATE_FORMATS = [
  'yyyy-MM-dd',
  'M/d/yyyy',
  'MM/dd/yyyy',
  'd-MMM-yyyy',
  'MMM d, yyyy',
  'MMMM d, yyyy',
] as const

// Fixed reference so parsing is deterministic and never reads the wall clock.
const REFERENCE = new Date(2000, 0, 1)

interface ParsedDate {
  ms: number
  hasTime: boolean
}

/** Strip currency symbols, thousands separators, %, and parenthesised negatives. */
function numericCandidate(value: string): string | null {
  const trimmed = value.trim()
  if (trimmed === '') {
    return null
  }
  const negative = /^\(.*\)$/.test(trimmed)
  const stripped = trimmed
    .replace(/^\(|\)$/g, '')
    .replace(/[$€£¥₹,\s]/g, '')
    .replace(/%$/, '')
  if (stripped === '' || !/\d/.test(stripped) || !/^[+-]?\d*\.?\d+$/.test(stripped)) {
    return null
  }
  return negative ? `-${stripped}` : stripped
}

export function isNumberLike(value: string): boolean {
  const candidate = numericCandidate(value)
  return candidate !== null && Number.isFinite(Number(candidate))
}

function parseDateValue(value: string): ParsedDate | null {
  const trimmed = value.trim()
  if (trimmed === '') {
    return null
  }
  for (const fmt of DATETIME_FORMATS) {
    const d = parse(trimmed, fmt, REFERENCE)
    if (isValid(d)) {
      return { ms: d.getTime(), hasTime: true }
    }
  }
  for (const fmt of DATE_FORMATS) {
    const d = parse(trimmed, fmt, REFERENCE)
    if (isValid(d)) {
      return { ms: d.getTime(), hasTime: false }
    }
  }
  return null
}

/**
 * Infer a column's type from the union of its non-empty values across both
 * tables. Numbers take priority over dates so bare years stay numeric;
 * date/datetime is only chosen when every non-empty value parses as one.
 */
export function detectColumnType(values: string[]): ColumnType {
  const nonEmpty = values.map((v) => v.trim()).filter((v) => v !== '')
  if (nonEmpty.length === 0) {
    return 'text'
  }
  if (nonEmpty.every(isNumberLike)) {
    return 'number'
  }
  let hasTime = false
  for (const value of nonEmpty) {
    const date = parseDateValue(value)
    if (!date) return 'text'
    hasTime ||= date.hasTime
  }
  return hasTime ? 'datetime' : 'date'
}

/**
 * Canonical comparison key for a value given its column type. Two cells are
 * "equal" iff their normalized forms match — so `1,000.00` equals `1000` and
 * `1/2/2024` equals `2024-01-02`. Unparseable values fall back to trimmed text.
 */
export function normalizeForCompare(value: string, type: ColumnType): string {
  const trimmed = value.trim()
  if (trimmed === '') {
    return ''
  }
  if (type === 'number') {
    const candidate = numericCandidate(trimmed)
    return candidate !== null ? String(currency(candidate).value) : trimmed
  }
  if (type === 'date' || type === 'datetime') {
    const parsed = parseDateValue(trimmed)
    return parsed !== null ? String(parsed.ms) : trimmed
  }
  return trimmed
}
