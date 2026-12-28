import type { Reply, Requests } from './image-worker.ts';

type Job = { type: keyof Requests; input: unknown; order: () => number; done: (result: never) => void; fail: (error: Error) => void; worker?: Worker };

export const stopped = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

// Runs jobs in workers, lowest order first. Stopping a running job ends its worker,
// because an encoder cannot be interrupted.
export function pool(size: () => number) {
  let jobs: Job[] = [];
  let idle: Worker[] = [];

  function finish(job: Job, worker?: Worker) {
    jobs = jobs.filter(other => other !== job);
    if (worker) idle.push(worker);
    else job.worker?.terminate();
    next();
  }

  function next() {
    const waiting = jobs.filter(job => !job.worker).sort((a, b) => a.order() - b.order());
    const free = size() - jobs.filter(job => job.worker).length;
    for (const job of waiting.slice(0, Math.max(0, free))) {
      const worker = job.worker = idle.pop() ?? new Worker(new URL('./image-worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        // Encoders keep the memory of the largest picture they saw, and may not work after a failure.
        finish(job, 'result' in data && size() > 1 ? worker : undefined);
        if ('result' in data) job.done(data.result as never);
        else job.fail(new Error(data.problem));
      };
      worker.onerror = event => {
        event.preventDefault();
        finish(job);
        job.fail(new Error());
      };
      worker.postMessage({ type: job.type, input: job.input });
    }
  }

  function run<K extends keyof Requests>(type: K, input: Requests[K]['input'], order: () => number) {
    let job: Job;
    const result = new Promise<Requests[K]['result']>((done, fail) => {
      jobs.push(job = { type, input, order, done, fail });
      next();
    });
    return {
      result,
      stop() {
        if (!jobs.includes(job)) return;
        finish(job);
        job.fail(new DOMException('Stopped', 'AbortError'));
      },
    };
  }

  function clear() {
    for (const { worker, fail } of jobs) {
      worker?.terminate();
      fail(new DOMException('Stopped', 'AbortError'));
    }
    for (const worker of idle) worker.terminate();
    jobs = [];
    idle = [];
  }

  return { run, clear };
}
