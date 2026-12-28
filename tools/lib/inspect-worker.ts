import { checksum } from './checksums.ts';
import type { Sum } from './checksums.ts';
import { look } from './file-details.ts';
import type { Report } from './file-details.ts';

export type Job = { file: File; sum?: Sum };
export type Answer = { progress: number } | { report: Report } | { sum: string } | { error: true };

self.addEventListener('message', async ({ data: { file, sum } }: MessageEvent<Job>) => {
  const answer = (value: Answer) => self.postMessage(value);
  try {
    if (sum) answer({ sum: await checksum(file, sum, progress => answer({ progress })) });
    else answer({ report: await look(file, file.name) });
  } catch {
    answer({ error: true });
  }
});
