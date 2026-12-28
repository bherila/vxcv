export const lowest = 10;
export const highest = 90;

export type Attempt = { quality: number; bytes: Uint8Array };

// Finds the highest quality that fits. Sizes grow roughly by a constant factor per
// step of quality, so guessing on that curve needs about half the tries of halving.
// Gives the smallest attempt when nothing fits.
export async function fit(limit: number, encode: (quality: number) => Promise<Uint8Array>): Promise<Attempt> {
  const attempt = async (quality: number) => ({ quality, bytes: await encode(quality) });
  let above = await attempt(highest);
  if (above.bytes.length <= limit) return above;
  let below = await attempt(lowest);
  if (below.bytes.length > limit) return below.bytes.length <= above.bytes.length ? below : above;
  for (let halve = false; above.quality - below.quality > 1 && below.bytes.length < limit * 0.97; halve = !halve) {
    const [low, high, goal] = [below.bytes.length, above.bytes.length, limit * 0.985].map(Math.log);
    const guess = halve || high <= low ? 0.5 : (goal - low) / (high - low);
    const span = above.quality - below.quality;
    const next = await attempt(below.quality + Math.min(span - 1, Math.max(1, Math.round(span * guess))));
    if (next.bytes.length <= limit) below = next;
    else above = next;
  }
  return below;
}
