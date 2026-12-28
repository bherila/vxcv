import EngineWorker from './engine/worker.ts?worker&inline';
import type { Reply, Requests } from './engine/worker.ts';

type Progress = (label: string, done: number, total: number) => void;

// Runs one request at a time. Stopping ends the worker, which also frees its memory.
export function engine() {
  let worker: Worker | undefined;
  let end: ((error: Error) => void) | undefined;

  function stop() {
    worker?.terminate();
    worker = undefined;
    end?.(new DOMException('Stopped', 'AbortError'));
    end = undefined;
  }

  function ask<K extends keyof Requests>(type: K, input: Requests[K]['input'], progress?: Progress) {
    return new Promise<Requests[K]['result']>((resolve, reject) => {
      worker ??= new EngineWorker();
      end = reject;
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (data.type === 'progress') return progress?.(data.label, data.done, data.total);
        end = undefined;
        if (data.type === 'done') resolve(data.result as Requests[K]['result']);
        else reject(new Error('Unsupported document'));
      };
      worker.onerror = event => {
        event.preventDefault();
        end = undefined;
        stop();
        reject(new Error('The worker stopped'));
      };
      worker.postMessage({ type, input });
    });
  }

  return { ask, stop };
}
