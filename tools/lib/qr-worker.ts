import { readCodes } from './qr-read.ts';

// The reader takes images up to 4096 pixels a side.
const largest = 4096;

self.addEventListener('message', async ({ data: files }: MessageEvent<File[]>) => {
  const results: (string[] | null)[] = [];
  for (const file of files) {
    const image = await createImageBitmap(file).catch(() => null);
    results.push(image && await readCodes((scale, background) => {
      const fit = Math.min(1, largest / Math.max(image.width, image.height)) * scale;
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.width * fit)), Math.max(1, Math.round(image.height * fit)));
      if (Math.max(canvas.width, canvas.height) > largest) return null;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.fillStyle = background;
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return context.getImageData(0, 0, canvas.width, canvas.height);
    }));
    image?.close();
  }
  self.postMessage(results);
});
