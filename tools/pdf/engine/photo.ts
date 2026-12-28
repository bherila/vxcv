// PDF readers ignore a photo's orientation tag, so turn the page instead.
// The other tags stay behind. They can hold the place where a photo was taken.
export function readPhoto(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = [bytes.subarray(0, 2)];
  let turn = 0;
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda) {
    const marker = bytes[at + 1];
    if (marker === 0xff) { at++; continue; }
    const end = at + 2 + view.getUint16(at + 2);
    const exif = marker === 0xe1 && end <= bytes.length && view.getUint32(at + 4) === 0x45786966;
    if (exif) turn = orientation(new DataView(bytes.buffer, bytes.byteOffset + at + 10, Math.max(0, end - at - 10)));
    // Keep the JFIF header, the color profile and Adobe's color transform.
    const needed = marker < 0xe0 || marker > 0xef && marker !== 0xfe || [0xe0, 0xe2, 0xee].includes(marker);
    if (needed) parts.push(bytes.subarray(at, end));
    at = end;
  }
  parts.push(bytes.subarray(at));
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let used = 0;
  for (const part of parts) { out.set(part, used); used += part.length; }
  return { bytes: out, turn };
}

function orientation(tiff: DataView) {
  try {
    const little = tiff.getUint16(0) === 0x4949;
    const start = tiff.getUint32(4, little);
    for (let i = 0; i < tiff.getUint16(start, little); i++) {
      const entry = start + 2 + i * 12;
      if (tiff.getUint16(entry, little) === 0x112) return [0, 0, 0, 180, 180, 90, 90, 270, 270][tiff.getUint16(entry + 8, little)] ?? 0;
    }
  } catch { /* A damaged tag says nothing about orientation. */ }
  return 0;
}
