// "1, 4-6" becomes page indices in order. Pages beyond the end are ignored.
export function parsePages(text: string, count: number) {
  const chosen = new Set<number>();
  for (const part of text.split(',')) {
    const match = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(part);
    if (!match) return null;
    const ends = [Number(match[1]), Number(match[2] ?? match[1])].sort((a, b) => a - b);
    for (let page = Math.max(1, ends[0]); page <= Math.min(count, ends[1]); page++) chosen.add(page - 1);
  }
  return chosen.size ? [...chosen].sort((a, b) => a - b) : null;
}
