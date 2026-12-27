import { decode, encode } from '@toon-format/toon';

// Compare decimal digits and scale, allowing spelling changes like 1.0e2 -> 100.
function decimal(token: string) {
  const [base, exponent = '0'] = token.toLowerCase().split('e');
  const [whole, fraction = ''] = base.split('.');
  const digits = (whole + fraction).replace(/^-?0*/, '');
  if (!digits) return '0';
  const significant = digits.replace(/0+$/, '');
  const scale = Number(exponent) - fraction.length + digits.length - significant.length;
  return significant + 'e' + scale;
}

function checkNumbers(input: string) {
  // Skip quoted strings and keys. Inspect complete scalar fields, including
  // TOON list items and rows with comma, tab or pipe delimiters.
  for (const [field] of input.matchAll(/"(?:[^"\\]|\\.)*"|[^":,|\t\r\n[\]{}]+/g)) {
    const value = field.trim().replace(/^-\s+/, '');
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) continue;
    const number = Number(value);
    if (!Number.isFinite(number) || Math.abs(number) > Number.MAX_SAFE_INTEGER ||
        decimal(value) !== decimal(String(number))) {
      throw new Error('This number cannot be converted safely. Put it in quotes to keep all digits.');
    }
  }
}

export function toonToJson(input: string) {
  checkNumbers(input);
  return JSON.stringify(decode(input), null, 2);
}

export function jsonToToon(input: string) {
  const value = JSON.parse(input);
  checkNumbers(input);
  return encode(value);
}
