import { UTCDateMini } from '@date-fns/utc'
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

// These are spreadsheet wall times. Parsing in UTC avoids local DST gaps.
const REFERENCE = new UTCDateMini(2000, 0, 1)

interface ParsedDate {
  ms: number
  hasTime: boolean
}

/** Compare decimal digits directly, including values beyond Number precision. */
function normalizeNumber(value: string): string | null {
  const text = value.trim()
  const accounting = text.startsWith('(') && text.endsWith(')')
  const number = (accounting ? text.slice(1, -1) : text).replace(/[$€£¥₹\s]/g, '')
  const match = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d+))?(%?)$/.exec(number)
  if (!match) return null

  const [, sign, integer, decimals = '', percent] = match
  if ((!integer && !decimals) || (accounting && sign)) return null
  let whole = integer.replaceAll(',', '')
  let fraction = decimals
  if (percent) {
    // Move the decimal point two places without rounding small percentages.
    fraction = whole.slice(-2).padStart(2, '0') + fraction
    whole = whole.slice(0, -2)
  }

  whole = whole.replace(/^0+/, '') || '0'
  let end = fraction.length
  while (end && fraction[end - 1] === '0') end--
  if (whole === '0' && !end) return '0'
  const prefix = accounting || sign === '-' ? '-' : ''
  return prefix + whole + (end ? '.' + fraction.slice(0, end) : '')
}

export function isNumberLike(value: string): boolean {
  return normalizeNumber(value) !== null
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
    return normalizeNumber(trimmed) ?? trimmed
  }
  if (type === 'date' || type === 'datetime') {
    const parsed = parseDateValue(trimmed)
    return parsed !== null ? String(parsed.ms) : trimmed
  }
  return trimmed
}
