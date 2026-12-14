export interface BoundedQueueOptions {
  readonly concurrency?: number;
  readonly maxAttempts?: number;
  readonly backoffMs?: number;
}

interface QueuedTask {
  readonly name: string;
  readonly run: () => Promise<void>;
  readonly onFailure?: (error: unknown) => Promise<void> | void;
}

/**
 * In-process bounded-concurrency job queue with retries and graceful drain.
 */
export class BoundedQueue {
  private readonly concurrency: number;
  private readonly maxAttempts: number;
  private readonly backoffMs: number;
  private readonly pending: QueuedTask[] = [];
  private active = 0;
  private stopped = false;
  private drainResolvers: Array<() => void> = [];

  constructor(options: BoundedQueueOptions = {}) {
    this.concurrency = Math.max(1, options.concurrency ?? 4);
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 2);
    this.backoffMs = Math.max(0, options.backoffMs ?? 250);
  }

  enqueue(
    name: string,
    run: () => Promise<void>,
    onFailure?: (error: unknown) => Promise<void> | void
  ): void {
    if (this.stopped) {
      throw new Error(`Queue is stopped; cannot enqueue "${name}"`);
    }
    this.pending.push({ name, run, onFailure });
    this.pump();
  }

  pendingCount(): number {
    return this.pending.length;
  }

  activeCount(): number {
    return this.active;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.drain();
  }

  async drain(): Promise<void> {
    if (this.pending.length === 0 && this.active === 0) return;
    await new Promise<void>((resolve) => {
      this.drainResolvers.push(resolve);
    });
  }

  private pump(): void {
    while (this.active < this.concurrency && this.pending.length > 0) {
      const task = this.pending.shift()!;
      this.active++;
      void this.execute(task);
    }
  }

  private async execute(task: QueuedTask): Promise<void> {
    let lastError: unknown;
    try {
      for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
        try {
          await task.run();
          lastError = undefined;
          break;
        } catch (error) {
          lastError = error;
          if (attempt < this.maxAttempts && this.backoffMs > 0) {
            await new Promise((resolve) =>
              setTimeout(resolve, this.backoffMs * attempt)
            );
          }
        }
      }

      if (lastError !== undefined && task.onFailure) {
        await task.onFailure(lastError);
      }
    } finally {
      this.active--;
      this.pump();
      if (this.pending.length === 0 && this.active === 0) {
        const resolvers = this.drainResolvers;
        this.drainResolvers = [];
        for (const resolve of resolvers) resolve();
      }
    }
  }
}

/**
 * Per-user sliding-window rate limiter.
 */
export class RateLimiter {
  private readonly windows = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number
  ) {}

  allow(userId: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const timestamps = (this.windows.get(userId) ?? []).filter(
      (ts) => ts > cutoff
    );

    if (timestamps.length >= this.maxRequests) {
      this.windows.set(userId, timestamps);
      return false;
    }

    timestamps.push(now);
    this.windows.set(userId, timestamps);
    return true;
  }
}
