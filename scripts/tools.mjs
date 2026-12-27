export const tools = [
  ['markdown', 'Markdown', 'M↓', 'Preview Markdown with code highlighting, tables and diagrams.'],
  ['toon', 'TOON ↔ JSON', '⇄', 'Convert between TOON and JSON as you type.'],
  ['table-diff', 'Table Diff', '▦', 'Compare two tables pasted from a spreadsheet.'],
  ['json', 'JSON', '{}', 'Validate, format or minify JSON without rounding large numbers.'],
  ['csv', 'CSV ↔ JSON', 'a,b', 'Convert between CSV tables and JSON records.'],
  ['diff', 'Text Diff', '±', 'Compare text line by line and copy the changes.'],
  ['base64', 'Base64 & URL', '%', 'Encode and decode UTF-8 text or URL components.'],
  ['time', 'Time', '◷', 'Convert Unix seconds, milliseconds and ISO dates.'],
  ['uuid', 'UUID', '#', 'Generate and copy random version 4 UUIDs.'],
  ['tokens', 'Tokens', 'Aa', 'Count text tokens locally with o200k_base or cl100k_base.'],
].map(([slug, name, icon, description]) => ({slug, name, icon, description}));
