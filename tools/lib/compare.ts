import { diffArrays } from 'diff';

function lines(text: string) {
  return text ? text.split(/(?<=\n)/) : [];
}

// diffLines' ignoreWhitespace also trims the final newline. Keep each
// terminator on its line and compare it separately from the trimmed text.
function sameTrimmedLine(left: string, right: string) {
  return left.endsWith('\n') === right.endsWith('\n') && left.trim() === right.trim();
}

export function compareLines(before: string, after: string, ignoreWhitespace: boolean) {
  const changes = diffArrays(lines(before), lines(after), {
    comparator: ignoreWhitespace ? sameTrimmedLine : undefined,
    timeout: 1500,
    maxEditLength: 6000,
  });
  if (!changes) throw new Error('Too many differences. Compare shorter sections.');
  let added = 0;
  let removed = 0;
  const parts = changes.map(change => {
    if (change.added) added += change.count;
    if (change.removed) removed += change.count;
    const tag = change.added ? 'ins' : change.removed ? 'del' : 'span';
    const prefix = change.added ? '+ ' : change.removed ? '- ' : '  ';
    let text = change.value.map(line => prefix + line).join('');
    if (!text.endsWith('\n')) text += '\n\\ No newline at end\n';
    return { tag, text };
  });
  return { parts, added, removed };
}
