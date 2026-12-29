// Clockwise from the top left, in fractions of the oriented photo.
export type Point = { x: number; y: number };
export type Corners = [Point, Point, Point, Point];
export type Mode = 'color' | 'gray' | 'contrast';
export const full = (): Corners => [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

// Keep all four turns clockwise and reject very thin triangles. In particular
// this keeps the denominator of the perspective transform away from zero.
export function convex(points: Corners) {
  return points.every(({ x, y }, i) => {
    const b = points[(i + 1) % 4], c = points[(i + 2) % 4];
    return x >= 0 && y >= 0 && x <= 1 && y <= 1 &&
      (b.x - x) * (c.y - y) - (b.y - y) * (c.x - x) > 0.01;
  });
}

// A light sheet on a darker desk has four extrema along the diagonals.
// Sample an inset border for the background and fall back to all four edges
// when there isn't enough contrast or the proposed outline covers very little.
export function detect({ data, width, height }: ImageData): Corners | null {
  const light = (x: number, y: number) => {
    const i = 4 * (y * width + x);
    return (data[i] + data[i + 1] * 2 + data[i + 2]) / 4;
  };
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 160));
  const border = [];
  for (let x = 0; x < width; x += stride) border.push(light(x, 0), light(x, height - 1));
  for (let y = 0; y < height; y += stride) border.push(light(0, y), light(width - 1, y));
  border.sort((a, b) => a - b);
  const threshold = Math.max(150, border[border.length >> 1] + 36);
  if (threshold > 255) return null;
  const scores = [-Infinity, -Infinity, -Infinity, -Infinity];
  const corners = full();
  let bright = 0;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      if (light(x, y) < threshold) continue;
      bright++;
      const u = x / width, v = y / height;
      const values = [-u - v, u - v, u + v, v - u];
      for (let i = 0; i < 4; i++) {
        if (scores[i] >= values[i]) continue;
        scores[i] = values[i];
        corners[i] = { x: u, y: v };
      }
    }
  }
  return bright * stride * stride > width * height * .12 && convex(corners) ? corners : null;
}

// Map a unit square to the photographed quadrilateral. The two projective
// terms vanish on parallelograms, where this reduces to an affine map.
export function projection([a, b, c, d]: Corners) {
  const dx = a.x - b.x + c.x - d.x, dy = a.y - b.y + c.y - d.y;
  const det = (b.x - c.x) * (d.y - c.y) - (d.x - c.x) * (b.y - c.y);
  const g = (dx * (d.y - c.y) - dy * (d.x - c.x)) / det;
  const h = (dy * (b.x - c.x) - dx * (b.y - c.y)) / det;
  return {
    xx: (1 + g) * b.x - a.x, xy: (1 + h) * d.x - a.x, x0: a.x,
    yx: (1 + g) * b.y - a.y, yy: (1 + h) * d.y - a.y, y0: a.y, g, h,
  };
}

export function straighten(source: ImageData, corners: Corners, mode: Mode, maxSide: number) {
  if (!convex(corners)) throw new Error('Invalid corners');
  const { width: w, height: h, data } = source;
  const edge = (i: number, a = corners[i], b = corners[(i + 1) % 4]) =>
    Math.hypot(w * (a.x - b.x), h * (a.y - b.y));
  const width = Math.max(edge(0), edge(2)), height = Math.max(edge(1), edge(3));
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const page = new ImageData(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const out = page.data;
  const p = projection(corners);
  let at = 0;
  for (let row = 0; row < page.height; row++) {
    const v = (row + 0.5) / page.height;
    for (let col = 0; col < page.width; col++) {
      const u = (col + 0.5) / page.width;
      const z = 1 / (p.g * u + p.h * v + 1);
      const x = Math.min(w - 1, Math.max(0, w * (p.xx * u + p.xy * v + p.x0) * z - 0.5));
      const y = Math.min(h - 1, Math.max(0, h * (p.yx * u + p.yy * v + p.y0) * z - 0.5));
      const left = Math.floor(x), top = Math.floor(y), fx = x - left, fy = y - top;
      const a = 4 * (top * w + left), b = a + (left + 1 < w ? 4 : 0), step = top + 1 < h ? w * 4 : 0;
      for (let i = 0; i < 3; i++) {
        const upper = data[a + i] * (1 - fx) + data[b + i] * fx;
        const lower = data[a + step + i] * (1 - fx) + data[b + step + i] * fx;
        out[at + i] = upper * (1 - fy) + lower * fy;
      }
      if (mode !== 'color') {
        const gray = (out[at] * 54 + out[at + 1] * 183 + out[at + 2] * 19) / 256;
        out[at] = out[at + 1] = out[at + 2] = mode === 'gray' ? gray : (gray - 135) * 2 + 135;
      }
      out[at + 3] = 255;
      at += 4;
    }
  }
  return page;
}
