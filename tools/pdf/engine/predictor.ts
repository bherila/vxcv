// Flate streams often store each pixel as a difference from its neighbors.
// Undo that for 8-bit samples. The PDF names the method with a number: 2 for
// TIFF, and 10 or more for PNG, where each row starts with its own filter type.
// Works in place, and returns nothing when the data does not match the image.
export function undoPredictor(data: Uint8Array, predictor: number, width: number, height: number, channels: number) {
  const row = width * channels;
  const png = predictor >= 10;
  if (data.length !== (row + (png ? 1 : 0)) * height) return null;
  if (predictor === 1) return data;
  if (predictor === 2) {
    for (let start = 0; start < data.length; start += row) {
      for (let i = start + channels; i < start + row; i++) data[i] += data[i - channels];
    }
    return data;
  }
  if (!png) return null;
  for (let y = 0; y < height; y++) {
    const to = y * row;
    const from = to + y + 1;
    const filter = data[from - 1];
    if (filter > 4) return null;
    for (let i = 0; i < row; i++) {
      const left = i < channels ? 0 : data[to + i - channels];
      const up = y ? data[to + i - row] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const corner = y && i >= channels ? data[to + i - row - channels] : 0;
        const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      data[to + i] = data[from + i] + guess;
    }
  }
  return data.subarray(0, row * height);
}
