import './table-diff.css'
import { computeDiff } from './table-diff/computeDiff.ts'
import { parseTsv, TableSizeError } from './table-diff/parseTsv.ts'
import type { DiffCell, DiffResult, DiffStatus } from './table-diff/types.ts'

const form = document.querySelector<HTMLFormElement>('#diff-form')!
const compare = form.querySelector<HTMLButtonElement>('[type="submit"]')!
const cancel = form.querySelector<HTMLButtonElement>('[type="button"]')!
const results = document.querySelector<HTMLElement>('#comparison')!
const keys = results.querySelector<HTMLFieldSetElement>('#key-columns')!
const choices = keys.querySelector('div')!
const showUnchanged = results.querySelector<HTMLInputElement>('#show-unchanged')!
const summary = results.querySelector<HTMLElement>('#diff-summary')!
const warnings = results.querySelector('#diff-warnings')!
const empty = results.querySelector<HTMLElement>('#diff-empty')!
const scroll = results.querySelector<HTMLElement>('#diff-scroll')!
const head = scroll.querySelector('tr')!
const body = scroll.querySelector('tbody')!

// Spreadsheet strings are always text, including headers and warning messages.
function element<T extends keyof HTMLElementTagNameMap>(tag: T, text: string, classes = '') {
  const node = document.createElement(tag)
  node.textContent = text
  node.className = classes
  return node
}

function source(id: string) {
  const input = form.querySelector<HTMLTextAreaElement>(id)!
  const panel = input.closest('fieldset')!
  const header = panel.querySelector('input')!
  const count = panel.querySelector('output')!
  const columns = panel.querySelector('ul')!

  function preview() {
    let table
    try {
      table = parseTsv(input.value, header.checked)
    } catch (error) {
      if (!(error instanceof TableSizeError)) throw error
      input.setCustomValidity(error.message)
      count.classList.add('error')
      count.value = error.message
      columns.replaceChildren()
      return null
    }
    input.setCustomValidity('')
    count.classList.remove('error')
    const rows = table.rows.length
    const width = table.headers.length
    count.value = width ? rows + (rows === 1 ? ' row' : ' rows') + ' · ' + width + (width === 1 ? ' column' : ' columns') : ''
    columns.replaceChildren(...table.headers.map(name => element('li', name)))
    return table
  }

  panel.addEventListener('input', preview)
  preview()
  return {
    preview,
    commit() {
      input.defaultValue = input.value
      header.defaultChecked = header.checked
    },
  }
}

const original = source('#original')
const updated = source('#updated')

function renderCell(cell: DiffCell) {
  const td = element('td', '')
  if (!cell.changed) {
    td.textContent = cell.display || '—'
    return td
  }
  const change = (tag: 'del' | 'ins', value: string | undefined) => {
    const node = element(tag, value || '')
    if (!value) node.append(element('em', '(blank)'))
    return node
  }
  td.tabIndex = 0
  td.className = 'modified'
  td.append(
    element('span', 'Old value ', 'sr-only'), change('del', cell.oldValue),
    element('span', ' → '), element('span', 'New value ', 'sr-only'), change('ins', cell.newValue),
  )
  return td
}

function renderRows(diff: DiffResult) {
  const fragment = document.createDocumentFragment()
  for (const row of diff.rows) {
    if (!showUnchanged.checked && row.status === 'unchanged') continue
    const tr = document.createElement('tr')
    tr.className = row.status
    const status = element('th', row.status)
    status.scope = 'row'
    tr.append(status)
    for (const column of diff.columns) tr.append(renderCell(row.cells[column.name]!))
    fragment.append(tr)
  }
  body.replaceChildren(fragment)
  scroll.hidden = body.rows.length === 0
  empty.hidden = !scroll.hidden
  empty.textContent = diff.summary.unchanged && !showUnchanged.checked
    ? 'No changes found. Unchanged rows are hidden.'
    : 'No rows to show.'
}

function render(diff: DiffResult) {
  warnings.replaceChildren(...diff.warnings.map(message => element('li', message)))
  summary.hidden = diff.rows.length === 0
  for (const status of Object.keys(diff.summary) as DiffStatus[]) {
    summary.querySelector('[data-count="' + status + '"]')!.textContent = String(diff.summary[status])
  }

  head.replaceChildren(element('th', 'Status'))
  for (const column of diff.columns) {
    const th = element('th', column.name)
    th.scope = 'col'
    if (!column.common) th.classList.add('exclusive')
    const key = column.common && diff.keyColumns.includes(column.name)
    th.append(element('span', (key ? 'Key · ' : '') + column.type))
    head.append(th)
  }
  renderRows(diff)
  showUnchanged.onchange = () => renderRows(diff)
}

form.addEventListener('input', () => {
  cancel.hidden = false
  results.hidden = true
})

cancel.addEventListener('click', () => {
  form.reset()
  original.preview()
  updated.preview()
  cancel.hidden = true
  results.hidden = !head.hasChildNodes()
  compare.focus()
})

function selectedKeys() {
  return Array.from(choices.querySelectorAll<HTMLInputElement>('input:checked'), box => box.value)
}

form.addEventListener('submit', event => {
  event.preventDefault()
  const first = original.preview()
  const second = updated.preview()
  if (!first || !second) return
  original.commit()
  updated.commit()
  const diff = computeDiff(first, second, selectedKeys())
  const common = diff.columns.filter(column => column.common)
  keys.hidden = common.length === 0
  choices.replaceChildren()
  for (const column of common) {
    const label = element('label', '')
    const box = element('input', '')
    box.type = 'checkbox'
    box.value = column.name
    box.checked = diff.keyColumns.includes(column.name)
    label.append(box, column.name, element('span', column.type))
    choices.append(label)
  }
  choices.onchange = event => {
    const selected = selectedKeys()
    if (!selected.length && event.target instanceof HTMLInputElement) {
      event.target.checked = true
      return
    }
    render(computeDiff(first, second, selected))
  }
  cancel.hidden = true
  results.hidden = false
  render(diff)
  results.querySelector<HTMLElement>('#comparison-title')!.focus()
})
compare.disabled = false
