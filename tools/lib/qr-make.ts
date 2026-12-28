import { encodeQR } from 'qr';

export type Matrix = boolean[][];
export type Wifi = { name: string; password: string; security: string; hidden: boolean };
export type Contact = { given: string; family: string; phone: string; email: string };

const quietZone = 4;

export function wifiText({ name, password, security, hidden }: Wifi) {
  const escape = (text: string) => text.replace(/[\\;,:"]/g, '\\$&');
  // Quotes keep a name like CAFE from being read as hexadecimal bytes.
  const ssid = /^[0-9a-f]+$/i.test(name) ? '"' + name + '"' : escape(name);
  return 'WIFI:T:' + security + ';S:' + ssid + ';' +
    (security === 'nopass' ? '' : 'P:' + escape(password) + ';') + (hidden ? 'H:true;' : '') + ';';
}

export function contactText({ given, family, phone, email }: Contact) {
  const escape = (text: string) => text.trim().replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n');
  const [first, last, tel, mail] = [given, family, phone, email].map(escape);
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'N:' + last + ';' + first + ';;;',
    'FN:' + ([first, last].filter(Boolean).join(' ') || mail || tel),
    ...tel ? ['TEL:' + tel] : [],
    ...mail ? ['EMAIL:' + mail] : [],
    'END:VCARD',
    '',
  ].join('\r\n');
}

// How far a text exceeds the largest code, which depends on its characters.
export function excess(text: string) {
  const [limit, size] = /^\d*$/.test(text) ? [7089, text.length] :
    /^[0-9A-Z $%*+\-./:]*$/.test(text) ? [4296, text.length] : [2953, new TextEncoder().encode(text).length];
  return Math.max(0, size - limit);
}

// Medium error correction, or low when only that fits. The quiet zone is included.
export function make(text: string): Matrix {
  const encode = (ecc: 'medium' | 'low') => encodeQR(text, 'raw', { ecc, border: quietZone });
  try {
    return encode('medium');
  } catch {
    return encode('low');
  }
}

export function path(matrix: Matrix) {
  let d = '';
  matrix.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      const start = x;
      while (row[x + 1]) x++;
      d += 'M' + start + ' ' + y + 'h' + (x - start + 1) + 'v1H' + start + 'z';
    }
  });
  return d;
}

// Whole pixels per module, for at least 1200 pixels: 4 inches (10 cm) at 300 dpi.
export const scaleFor = (matrix: Matrix) => Math.ceil(1200 / matrix.length);

export function svg(matrix: Matrix) {
  const { length } = matrix;
  const size = length * scaleFor(matrix);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${length} ${length}" shape-rendering="crispEdges">` +
    `<path fill="#fff" d="M0 0h${length}v${length}H0z"/><path d="${path(matrix)}"/></svg>\n`;
}
