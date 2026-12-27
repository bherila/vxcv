// Validate with the native parser, then change only whitespace outside strings.
// Reserializing a parsed value would round long numbers and merge duplicate keys.
export function formatJson(text: string, indent: string) {
  JSON.parse(text);
  const compact = text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, part => part[0] === '"' ? part : '');
  if (!indent) return compact;
  let depth = 0;
  return compact.replace(/"(?:[^"\\]|\\.)*"|[{}[\],:]/g, (token, index) => {
    if (token.startsWith('"')) return token;
    if (token === ':') return ': ';
    if (token === '}' || token === ']') {
      if ('[{'.includes(compact[index - 1])) return token;
      depth--;
      return '\n' + indent.repeat(depth) + token;
    }
    if (token !== ',') {
      if (']}'.includes(compact[index + 1])) return token;
      if (++depth > 256) throw new Error('Too many nested levels to indent. Try Minify.');
    }
    return token + '\n' + indent.repeat(depth);
  });
}
