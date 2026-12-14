export interface JobQueue {
  enqueue(
    name: string,
    run: () => Promise<void>,
    onFailure?: (error: unknown) => Promise<void> | void
  ): void;
}
