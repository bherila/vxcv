import { diffLines } from 'diff';

export function compareLines(before: string, after: string, ignoreWhitespace: boolean) {
  const changes = diffLines(before, after, { ignoreWhitespace, timeout: 1500, maxEditLength: 6000 });
  if (!changes) throw new Error('Too many differences. Compare shorter sections.');
  let added = 0;
  let removed = 0;
  const parts = changes.map(change => {
    if (change.added) added += change.count;
    if (change.removed) removed += change.count;
    const tag = change.added ? 'ins' : change.removed ? 'del' : 'span';
    const prefix = change.added ? '+ ' : change.removed ? '- ' : '  ';
    const lines = change.value.split('\n');
    const last = change.value.endsWith('\n') ? '' : '\\ No newline at end\n';
    if (!last) lines.pop();
    return { tag, text: prefix + lines.join('\n' + prefix) + '\n' + last };
  });
  return { parts, added, removed };
}
