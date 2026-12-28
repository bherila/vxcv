// One line here gives a tool its page, route, directory link and offline copy.
// `takes` says why to send something there, and lists the tool in "Open in…" menus.
// `shares` allows links to saved documents, the only pages that contact bherila.net.
/** @type {{slug: string, name: string, icon: string, description: string, takes?: string, shares?: boolean}[]} */
export const tools = [
  ['markdown', 'Markdown', 'M3 18V6l5 7 5-7v12m6-12v12m-3-3 3 3 3-3', 'Preview Markdown with code highlighting, tables and diagrams.', {shares: true, takes: 'Preview it with formatting.'}],
  ['mask', 'Mask', 'M3 9q9-4 18 0 0 8-5 8-3 0-4-3-1 3-4 3-5 0-5-8M7 11.5h3m4 0h3', 'Swap names, emails and numbers for labels before you share text, then swap them back in the reply.', {takes: 'Hide private details in it.'}],
  ['toon', 'TOON ↔ JSON', 'M3 8h17l-4-4m5 12H4l4 4', 'Convert between TOON and JSON as you type.', {shares: true, takes: 'Convert between JSON and TOON.'}],
  ['table-diff', 'Table Diff', 'M3 4h18v16H3zM3 9h18M3 15h18M10 9v11', 'Compare two tables pasted from a spreadsheet.'],
  ['json', 'JSON', 'M9 3Q6 3 6 6v3q0 3-3 3 3 0 3 3v3q0 3 3 3M15 3q3 0 3 3v3q0 3 3 3-3 0-3 3v3q0 3-3 3', 'Validate, format or minify JSON without rounding large numbers.', {takes: 'Format or check it.'}],
  ['csv', 'CSV ↔ JSON', 'M4 3h11l5 5v13H4zM15 3v5h5M7 12h10M7 16h10M11 12v4', 'Convert between CSV tables and JSON records.', {takes: 'Convert between rows and records.'}],
  ['regex', 'Regex', 'M15 4v10m-4.3-7.5 8.6 5m0-5-8.6 5M4 17h4v4H4z', 'Test a pattern, list its matches or turn capture groups into CSV.', {takes: 'Search it with a pattern.'}],
  ['text', 'Text', 'M4 6h16M4 11h10M4 16h7m6-5v9m-3-3 3 3 3-3', 'Clean up lists and text, one step at a time.', {takes: 'Sort, clean or replace in it.'}],
  ['pdf', 'PDF', 'M6 2h9l5 5v15H6zM15 2v5h5M3 12l3-3 3 3M9 17h8M9 13h8', 'Make a PDF smaller, or combine and rearrange its pages.', {takes: 'Compress or rearrange it.'}],
  ['images', 'Images', 'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M17 8.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0', 'Shrink, crop and convert photos, and remove what they reveal.', {takes: 'Compress or convert it.'}],
  ['diff', 'Text Diff', 'M3 7h6M6 4v6m9 7h6M16 3 8 21', 'Compare text line by line and copy the changes.', {takes: 'Compare it with another version.'}],
  ['inspect', 'Inspect', 'M14 3H5v18h6M14 3l4 4v2M14 3v4h4M8 10h4M8 14h2m10 7-2.5-2.5M19 15.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0', 'See what a file really is, what it reveals about you, and whether it’s the one you expected.', {takes: 'See what it is and what it reveals.'}],
  ['base64', 'Base64 & URL', 'M5 19 19 5M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0m12 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0', 'Encode and decode UTF-8 text or URL components.', {takes: 'Encode or decode it.'}],
  ['qr', 'QR codes', 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM21 14v3M21 21h-4', 'Make a code, or read one from an image, without sending it anywhere.', {takes: 'Turn it into a QR code.'}],
  ['time', 'Time', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2', 'Convert Unix seconds, milliseconds and ISO dates.'],
  ['uuid', 'UUID', 'M10 3 6 21M18 3l-4 18M4 9h17M3 15h17', 'Generate and copy random version 4 UUIDs.'],
  ['tokens', 'Tokens', 'M12 3 3 8l9 5 9-5zM3 12l9 5 9-5M3 16l9 5 9-5', 'Count text tokens locally with o200k_base or cl100k_base.', {takes: 'Count its tokens.'}],
].map(([slug, name, icon, description, more]) => ({slug, name, icon, description, ...more}));
