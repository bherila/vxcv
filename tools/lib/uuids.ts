export function uuids(count: number) {
  if (!Number.isInteger(count) || count < 1 || count > 1000) {
    throw new Error('Enter a whole number from 1 to 1,000.');
  }
  if (!globalThis.crypto?.randomUUID) throw new Error('Use a browser with secure UUID support over HTTPS.');
  return Array.from({ length: count }, () => crypto.randomUUID()).join('\n');
}
