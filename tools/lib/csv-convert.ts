import Papa from 'papaparse';

export function csvToJson(text: string, delimiter: string) {
  const { data, errors } = Papa.parse<string[]>(text, { delimiter });
  if (errors.length) throw new Error(errors[0].message);
  const [keys, ...rows] = data;
  if (!keys || keys.some(key => !key.trim()) || new Set(keys).size !== keys.length) {
    throw new Error('The first row needs a unique, nonempty name for each column.');
  }
  if (/[\r\n]$/.test(text)) rows.pop();
  const records = rows.map((row, index) => {
    if (row.length !== keys.length) {
      throw new Error('Row ' + (index + 2) + ' should have ' + keys.length + ' fields.');
    }
    return Object.fromEntries(keys.map((key, column) => [key, row[column]]));
  });
  return JSON.stringify(records, null, 2);
}

export function jsonToCsv(text: string, delimiter: string) {
  const records = JSON.parse(text);
  if (!Array.isArray(records) || !records.length ||
      records.some(record => !record || typeof record !== 'object' || Array.isArray(record))) {
    throw new Error('Enter a nonempty JSON array of objects.');
  }
  // Sparse records can produce a much larger rectangular table than the input.
  const columns = new Set<string>();
  for (const record of records) {
    for (const key of Object.keys(record)) {
      columns.add(key);
      if (records.length * columns.size > 1_000_000) {
        throw new Error('The CSV exceeds 1,000,000 cells. Reduce the number of rows or columns.');
      }
    }
  }
  const keys = [...columns];
  if (!keys.length || keys.some(key => !key.trim())) throw new Error('Each column needs a name.');
  const rows = records.map(record => keys.map(key => {
    const value = Object.hasOwn(record, key) ? record[key] : null;
    if (value !== null && typeof value === 'object') throw new Error('Flatten nested arrays and objects first.');
    if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) {
      throw new Error('Quote large numbers in JSON to preserve their digits.');
    }
    return value ?? '';
  }));
  return Papa.unparse([keys, ...rows], { delimiter, newline: '\n', quotes: keys.length === 1 });
}
