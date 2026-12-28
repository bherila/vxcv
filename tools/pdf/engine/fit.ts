export const lowest = 96;
const highest = 300;

// One setting from 0 to 1 moves resolution and JPEG quality together.
export function setting(level: number, original: number) {
  const top = Math.min(highest, Math.max(lowest, original));
  return { dpi: Math.round(lowest + (top - lowest) * level), quality: 0.5 + 0.3 * level };
}

type Steps = {
  predict(level: number): Promise<number>; // an estimated file size
  build(level: number): Promise<number>; // the actual file size
};

// Find the sharpest copy within the limit. Building is slow, so search the
// estimates and correct them by how far off the last build was.
export async function fit(limit: number, { predict, build }: Steps) {
  let error = 1;
  let ceiling = 1;
  for (let attempt = 0; attempt < 4; attempt++) {
    let low = 0;
    let high = ceiling;
    const target = limit * 0.985 / error;
    if (await predict(high) <= target) low = high;
    else for (let i = 0; i < 6; i++) {
      const middle = (low + high) / 2;
      if (await predict(middle) <= target) low = middle;
      else high = middle;
    }
    // Building replaces the cached estimate with the actual size.
    const estimate = await predict(low);
    const size = await build(low);
    if (size <= limit || low === 0) return low;
    error = Math.max(error * 1.02, size / estimate);
    ceiling = low;
  }
  await build(0);
  return 0;
}
