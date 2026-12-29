import Papa from 'papaparse';
import { unzipSync } from 'fflate';
import read from 'read-excel-file/universal-single-thread';
import write from 'write-excel-file/universal-single-thread';

export type Sheet = { title: string; data: string[][]; formulas?: boolean };
export type Table = { columns: string[]; rows: string[][] };
export type Query = { filter: string; column: string; sort: string; descending: boolean; unique: boolean };
export type Format = 'csv' | 'json' | 'xlsx';
export const maxBytes = 10_000_000;
export const maxCells = 250_000;
export class Problem extends Error {}

function shape(rows: number, columns: number) {
  if (columns > 200 || rows * columns > maxCells) {
    throw new Problem('That table is too wide or too long. Choose up to 200 columns and 250,000 cells.');
  }
}

function width(data: string[][]) {
  return data.reduce((n, row) => Math.max(n, row.length), 0);
}

// Bound each session, including sheets that have not been selected yet.
export function checkSize(sheets: Sheet[]) {
  let cells = 0;
  let characters = 0;
  for (const { data } of sheets) {
    const columns = width(data);
    shape(data.length, columns);
    cells += data.length * columns;
    for (const row of data) for (const value of row) characters += value.length;
  }
  if (cells > maxCells || characters > 10_000_000 || sheets.length > 100) {
    throw new Problem('Choose fewer files. Open up to 100 sheets, 250,000 cells and 10 million characters at once.');
  }
}

function delimited(name: string, text: string): Sheet {
  const { data, errors } = Papa.parse<string[]>(text, {
    delimiter: /\.tsv$/i.test(name) ? '\t' : '',
    delimitersToGuess: [',', '\t', ';', '|'],
  });
  // A single column has no delimiter. Keep blank rows within the table.
  if (errors.some(error => error.code !== 'UndetectableDelimiter')) {
    throw new Problem('Check the quotes and separators in the text file.');
  }
  if (/[\r\n]$/.test(text)) data.pop();
  return { title: name, data };
}

export async function importFiles(files: File[]): Promise<Sheet[]> {
  if (files.reduce((sum, file) => sum + file.size, 0) > maxBytes) {
    throw new Problem('Choose up to 10 MB of files at a time.');
  }
  const sheets: Sheet[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.xlsx$/i.test(file.name)) {
      // Inspect archive sizes before asking the reader to decompress a workbook.
      let expanded = 0;
      unzipSync(bytes, { filter(entry) {
        expanded += entry.originalSize;
        if (expanded > 40_000_000) throw new Problem('This workbook expands to over 40 MB. Open a smaller workbook or export a sheet as CSV.');
        return false;
      } });
      const workbook = await read(bytes, { detailed: true, trim: false, parseNumber: String });
      for (const { sheet, cells } of workbook) {
        if (!cells.length) continue;
        shape(cells.length, cells[0].length);
        const data = cells.map(row => row.map(({ value }) => {
          if (value instanceof Date) return value.toISOString().replace(/T00:00:00\.000Z$/, '');
          return String(value ?? '');
        }));
        sheets.push({ title: file.name + ' · ' + sheet, data, formulas: cells.some(row => row.some(cell => cell.formula !== undefined)) });
      }
    } else if (/\.(csv|tsv)$/i.test(file.name)) {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (text.includes('\0')) throw new Problem('Save the text file as a UTF-8 CSV or TSV and try again.');
      if (text.length) sheets.push(delimited(file.name, text));
    } else throw new Problem('Choose an XLSX workbook or a UTF-8 CSV or TSV file.');
    checkSize(sheets);
  }
  if (!sheets.length) throw new Problem('No populated sheets were found.');
  return sheets;
}

function names(data: string[][], header: boolean) {
  const used = new Set<string>();
  const reserved = new Set(header ? data[0] : []);
  return Array.from({ length: width(data) }, (_, i) => {
    const original = header ? data[0][i] : '';
    const base = original?.trim() ? original : 'Column ' + (i + 1);
    let label = base;
    for (let n = 2; used.has(label) || (label !== original && reserved.has(label)); n++) label = base + ' (' + n + ')';
    used.add(label);
    return label;
  });
}

// Match headings by name, even if columns are in a different order.
export function combine(sheets: Sheet[], header: boolean): Table {
  const maps = sheets.map(sheet => names(sheet.data, header));
  const columns = [...new Set(maps.flat())];
  const count = sheets.reduce((n, sheet) => n + sheet.data.length - Number(header), 0);
  shape(count + 1, columns.length);
  const rows = sheets.flatMap(({ data }, index) => {
    const positions = columns.map(label => maps[index].indexOf(label));
    return data.slice(Number(header)).map(row => positions.map(at => row[at] ?? ''));
  });
  return { columns, rows };
}

export function select(table: Table, query: Query) {
  const { columns } = table;
  let rows = table.rows;
  if (query.filter) {
    const at = columns.indexOf(query.column);
    const term = query.filter.toLowerCase();
    const matches = (value: string) => value.toLowerCase().includes(term);
    rows = rows.filter(row => at < 0 ? row.some(matches) : matches(row[at]));
  }
  const matches = rows.length;
  if (query.unique) {
    const seen = new Set<string>();
    rows = rows.filter(row => {
      const key = JSON.stringify(row);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  const by = columns.indexOf(query.sort);
  if (by >= 0) {
    const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
    rows = rows.toSorted((a, b) => {
      const x = a[by], y = b[by];
      const numeric = x.trim() && y.trim() && Number.isFinite(Number(x)) && Number.isFinite(Number(y));
      const delta = numeric ? Number(x) - Number(y) : collator.compare(x, y);
      return query.descending ? -delta : delta;
    });
  }
  return { columns, rows, removed: matches - rows.length };
}

export async function exportTable({ columns, rows }: Table, format: Format): Promise<Blob> {
  if (format === 'json') {
    if (JSON.stringify(columns).length * rows.length > 20_000_000) {
      throw new Problem('The repeated column names would make a large JSON file. Shorten the names or export as CSV.');
    }
    const records = rows.map(row => Object.fromEntries(columns.map((key, index) => [key, row[index]])));
    return new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' });
  }
  const data = [columns, ...rows];
  if (format === 'xlsx') {
    if (data.some(row => row.some(value => value.length > 32767))) {
      throw new Problem('A cell is too long for Excel. Download CSV or JSON instead.');
    }
    return write(data).toBlob();
  }
  const csv = Papa.unparse(data, { escapeFormulae: true, quotes: columns.length === 1 });
  return new Blob([csv], { type: 'text/csv;charset=utf-8' });
}
