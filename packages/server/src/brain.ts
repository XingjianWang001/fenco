import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { GameState, Turn } from '@fenco/engine';
import type { Think } from './room.ts';

type Job = { game: GameState; seat: number; history: readonly string[]; budgetMs: number; resolve: (turn: Turn) => void; reject: (e: unknown) => void };

/**
 * Runs hard-computer searches on worker threads, so a long think never stalls the other rooms.
 * Jobs queue when every worker is busy; a crashed worker fails its job and is replaced.
 */
export class Brains {
  private readonly idle: Worker[] = [];
  private readonly busy = new Map<Worker, Job>();
  private readonly queue: Job[] = [];
  private closed = false;

  constructor(size = Math.min(2, Math.max(1, availableParallelism() - 1))) {
    for (let i = 0; i < size; i++) this.spawn();
  }

  readonly think: Think = (game, seat, history, budgetMs) => new Promise<Turn>((resolve, reject) => {
    if (this.closed) return reject(new Error('brains closed'));
    this.queue.push({ game, seat, history, budgetMs, resolve, reject });
    this.next();
  });

  async close(): Promise<void> {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.reject(new Error('brains closed'));
    await Promise.all([...this.idle, ...this.busy.keys()].map((w) => w.terminate()));
  }

  private spawn(): void {
    const worker = new Worker(new URL('./brain-worker.ts', import.meta.url));
    worker.on('message', (turn: Turn) => {
      this.busy.get(worker)?.resolve(turn);
      this.busy.delete(worker);
      this.idle.push(worker);
      this.next();
    });
    worker.on('error', (e) => {
      this.busy.get(worker)?.reject(e);
      this.busy.delete(worker);
      const i = this.idle.indexOf(worker);
      if (i >= 0) this.idle.splice(i, 1);
      if (!this.closed) { console.error('brain worker failed', e); this.spawn(); this.next(); }
    });
    this.idle.push(worker);
  }

  private next(): void {
    while (this.idle.length && this.queue.length) {
      const worker = this.idle.pop()!;
      const job = this.queue.shift()!;
      this.busy.set(worker, job);
      worker.postMessage({ game: job.game, seat: job.seat, history: job.history, budgetMs: job.budgetMs });
    }
  }
}
