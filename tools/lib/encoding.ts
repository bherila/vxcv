export function encodeText(text: string, mode: string) {
  if (mode === 'url') return encodeURIComponent(text);
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  const encoded = btoa(binary);
  return mode === 'base64url'
    ? encoded.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    : encoded;
}

export function decodeText(text: string, mode: string) {
  if (mode === 'url') {
    try {
      return decodeURIComponent(text);
    } catch {
      throw new Error('Check the percent escapes and UTF-8 in this URL component.');
    }
  }
  let input = text.replace(/\s/g, '');
  if (mode === 'base64url') {
    if (/[+/]/.test(input)) throw new Error('Use standard Base64 to decode + or /.');
    input = input.replaceAll('-', '+').replaceAll('_', '/');
  }
  let binary;
  try {
    binary = atob(input);
  } catch {
    throw new Error('Check the Base64 alphabet and padding.');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      .decode(Uint8Array.from(binary, char => char.charCodeAt(0)));
  } catch {
    throw new Error('The decoded bytes are not valid UTF-8 text.');
  }
}
