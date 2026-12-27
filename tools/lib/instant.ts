export function instant(input: string, unit: string) {
  const value = input.trim();
  let ms: number;
  if (unit === 'iso') {
    // Date.parse alone silently normalizes dates such as February 30.
    const match = /^((?:\d{4}|[+-]\d{6})-\d\d-\d\d)(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/i.exec(value);
    if (!match || !Number.isFinite(Date.parse(match[1])) || !new Date(match[1]).toISOString().startsWith(match[1] + 'T')) {
      throw new Error('Use a valid ISO date, or include Z or an offset with the time.');
    }
    ms = Date.parse(value);
  } else if (unit === 'seconds') {
    if (!/^[+-]?\d+(?:\.\d{1,3})?$/.test(value)) {
      throw new Error('Enter seconds with up to three decimal places.');
    }
    const [whole, fraction = ''] = value.split('.');
    ms = Number(whole + fraction.padEnd(3, '0'));
  } else {
    if (!/^[+-]?\d+$/.test(value)) throw new Error('Enter whole milliseconds.');
    ms = Number(value);
  }
  const date = new Date(ms);
  if (Number.isNaN(date.valueOf())) throw new Error('Timestamp outside the supported date range.');
  return date;
}
