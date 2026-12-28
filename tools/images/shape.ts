// Sizes and positions. Everything here is in whole pixels of the upright image.
export type Rect = { x: number; y: number; width: number; height: number };
export type Pose = { flip: boolean; turn: number }; // mirror left to right, then turn clockwise

// How each Exif orientation, from 1 to 8, becomes upright.
export function upright(orientation = 1): Pose {
  return {
    flip: [2, 4, 5, 7].includes(orientation),
    turn: [0, 0, 180, 180, 270, 90, 90, 270][orientation - 1] ?? 0,
  };
}

const sideways = (turn: number) => turn % 180 !== 0;
export const posed = (width: number, height: number, turn: number) => sideways(turn) ? { width: height, height: width } : { width, height };

type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];

// Places a picture of this size upright with its corner at 0, 0.
export function matrix({ flip, turn }: Pose, width: number, height: number): Matrix {
  const [a, b, c, d, e, f] = ({
    0: [1, 0, 0, 1, 0, 0],
    90: [0, 1, -1, 0, height, 0],
    180: [-1, 0, 0, -1, width, height],
    270: [0, -1, 1, 0, 0, width],
  } as Record<number, Matrix>)[turn];
  return flip ? [-a, -b, c, d, e + a * width, f + b * width] : [a, b, c, d, e, f];
}

// The part of the stored picture that ends up inside an upright rectangle.
export function stored(rect: Rect, pose: Pose, width: number, height: number): Rect {
  const [a, b, c, d, e, f] = matrix(pose, width, height);
  const back = (x: number, y: number) => [a * (x - e) + b * (y - f), c * (x - e) + d * (y - f)];
  const [x1, y1] = back(rect.x, rect.y);
  const [x2, y2] = back(rect.x + rect.width, rect.y + rect.height);
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}

// The same crop after the image turns clockwise by a quarter. `height` is from before the turn.
export function turned(rect: Rect, height: number): Rect {
  return { x: height - rect.y - rect.height, y: rect.x, width: rect.height, height: rect.width };
}

// Previews are at most this long, so big pictures stay light to show.
export const previewSide = 1400;

// Never enlarges. A side of 0 keeps every pixel.
export function fitted(width: number, height: number, side: number) {
  const scale = side ? Math.min(1, side / Math.max(width, height)) : 1;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

// The largest centered box with this shape, or the whole image for a free crop.
export function centered(ratio: number, width: number, height: number): Rect {
  const w = ratio ? clamp(Math.round(Math.min(width, height * ratio)), 1, width) : width;
  const h = ratio ? clamp(Math.round(w / ratio), 1, height) : height;
  return { x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), width: w, height: h };
}

export function moved(rect: Rect, dx: number, dy: number, width: number, height: number): Rect {
  return { ...rect, x: clamp(Math.round(rect.x + dx), 0, width - rect.width), y: clamp(Math.round(rect.y + dy), 0, height - rect.height) };
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

// Moves one corner while the opposite one stays. A ratio of 0 lets both sides change freely.
export function resized(rect: Rect, corner: Corner, dx: number, dy: number, ratio: number, width: number, height: number): Rect {
  const west = corner.endsWith('w');
  const north = corner.startsWith('n');
  const roomX = west ? rect.x + rect.width : width - rect.x;
  const roomY = north ? rect.y + rect.height : height - rect.y;
  const least = Math.min(16, rect.width, rect.height);
  let w = rect.width + (west ? -dx : dx);
  let h = rect.height + (north ? -dy : dy);
  if (ratio) {
    // Follow whichever direction moved further.
    if (Math.abs(dy) * ratio > Math.abs(dx)) w = h * ratio;
    w = clamp(w, least * Math.max(1, ratio), Math.min(roomX, roomY * ratio));
    h = w / ratio;
  }
  w = clamp(Math.round(w), least, roomX);
  h = clamp(Math.round(h), least, roomY);
  return { x: west ? rect.x + rect.width - w : rect.x, y: north ? rect.y + rect.height - h : rect.y, width: w, height: h };
}
