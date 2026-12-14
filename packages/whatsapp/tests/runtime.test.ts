import { describe, expect, test } from "vitest";
import { BoundedQueue, RateLimiter } from "../src/runtime";

describe("BoundedQueue", () => {
  test("bounds concurrency, retries failures once, and drains on stop", async () => {
    const queue = new BoundedQueue({
      concurrency: 2,
      maxAttempts: 2,
      backoffMs: 0,
    });

    let active = 0;
    let peak = 0;
    let retried = 0;
    const failures: string[] = [];

    for (let i = 0; i < 4; i++) {
      queue.enqueue(`ok-${i}`, async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 10));
        active--;
      });
    }

    queue.enqueue("flaky", async () => {
      retried++;
      if (retried === 1) throw new Error("transient");
    });

    queue.enqueue(
      "broken",
      async () => {
        throw new Error("permanent");
      },
      (err) => {
        failures.push((err as Error).message);
      }
    );

    await queue.stop();
    expect(peak).toBeLessThanOrEqual(2);
    expect(retried).toBe(2);
    expect(failures).toEqual(["permanent"]);
    expect(() => queue.enqueue("after-stop", async () => {})).toThrow(
      /stopped/
    );
  });
});

describe("RateLimiter", () => {
  test("allows up to maxRequests inside the window and resets once expired", () => {
    const limiter = new RateLimiter(2, 1000);
    expect(limiter.allow("u1", 100)).toBe(true);
    expect(limiter.allow("u1", 200)).toBe(true);
    expect(limiter.allow("u1", 300)).toBe(false);
    expect(limiter.allow("u1", 1101)).toBe(true);
  });
});
