export async function countText(text: string, encoding: string) {
  const tokenizer = encoding === 'cl100k_base'
    ? await import('gpt-tokenizer/encoding/cl100k_base')
    : await import('gpt-tokenizer/encoding/o200k_base');
  // Treat pasted special-token spellings as ordinary text.
  return tokenizer.countTokens(text, { disallowedSpecial: new Set<string>() });
}
