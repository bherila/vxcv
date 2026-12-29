import { checkSize, combine, exportTable, importFiles, Problem, select, type Format, type Query, type Sheet, type Table } from './spreadsheet.ts';

type Preview = Table & { count: number; input: number; removed: number; offset: number };
type Actions = {
  add: { input: File[]; result: { title: string; formulas: boolean }[] };
  view: { input: { selected: number[]; header: boolean; query: Query; offset: number }; result: Preview };
  save: { input: Format; result: Blob };
};
export type Request = { [K in keyof Actions]: { type: K; input: Actions[K]['input']; id: number } }[keyof Actions];
export type Result<K extends keyof Actions> = Actions[K]['result'];

const sheets: Sheet[] = [];
let current: Table | undefined;

async function run(request: Request) {
  const { type, input } = request;
  if (type === 'add') {
    const added = await importFiles(input);
    checkSize([...sheets, ...added]);
    sheets.push(...added);
    return added.map(({ title, formulas }) => ({ title, formulas: !!formulas }));
  }
  if (type === 'save') {
    if (!current) throw new Problem('Choose a sheet to export.');
    return exportTable(current, input);
  }
  current = undefined;
  const { selected, header, query, offset } = input;
  const table = combine(selected.map(index => sheets[index]), header);
  const { columns, rows, removed } = select(table, query);
  current = { columns, rows };
  // Keep the full result here. Only send a page at a time to the browser.
  return { columns, rows: rows.slice(offset, offset + 50), offset, input: table.rows.length, count: rows.length, removed };
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    self.postMessage({ id: data.id, value: await run(data) });
  } catch (error) {
    const message = data.type === 'add' ? 'Could not open these files. Check for damaged files, passwords or unsupported workbooks.' :
      'Could not prepare that result. Try fewer rows or columns.';
    self.postMessage({ id: data.id, error: error instanceof Problem ? error.message : message });
  }
};
