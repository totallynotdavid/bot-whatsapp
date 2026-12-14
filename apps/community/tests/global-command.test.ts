import { describe, expect, test, vi } from "vitest";
import { GlobalCommand } from "../src/application/commands/global-command";
import {
  formatPermissionDenied,
  formatGlobalBroadcastResult,
} from "../src/i18n/es";
import { Rank } from "../src/domain/user";
import { GLOBAL_BROADCAST_DELAY_MS } from "../src/config/constants";
import {
  OWNER_PHONE,
  REGULAR_PHONE,
  dm,
  makeBot,
  type BotDeps,
} from "./fixtures";

const ACTIVE_1 = "51911111111";
const ACTIVE_2 = "51933333333";
const LAPSED = "51944444444";

function setup() {
  return makeBot(({ userRepo, transport }) => [
    new GlobalCommand({ users: userRepo, messaging: transport }),
  ]);
}

const sentTo = (transport: BotDeps["transport"]) =>
  transport.sent.map((send) => send.chat.id);

// Everything sent except the command's own reply to the owner.
const broadcastTo = (transport: BotDeps["transport"]) =>
  sentTo(transport).filter((id) => id !== OWNER_PHONE);

async function addPremium(
  userRepo: BotDeps["userRepo"],
  phoneNumber: string,
  expiresInMs: number
): Promise<void> {
  await userRepo.upsertPremiumUser({
    phoneNumber,
    name: "Tester",
    rank: Rank.PREMIUM,
    premiumExpiresAt: new Date(Date.now() + expiresInMs),
  });
}

const addActivePremium = (userRepo: BotDeps["userRepo"], phone: string) =>
  addPremium(userRepo, phone, 86_400_000);

describe("/global command", () => {
  test("a non-owner is rejected before any send happens", async () => {
    const { executor, userRepo, transport } = setup();
    await addActivePremium(userRepo, ACTIVE_1);

    const result = await executor.execute(
      dm(REGULAR_PHONE, "/global hola a todos")
    );

    expect(result).toEqual({
      type: "error",
      userMessage: formatPermissionDenied(Rank.OWNER),
    });
    expect(sentTo(transport)).toEqual([REGULAR_PHONE]);
  });

  test("the owner broadcasts only to currently active premium users, skipping a lapsed one", async () => {
    const { executor, userRepo, transport } = setup();
    await addActivePremium(userRepo, ACTIVE_1);
    await addActivePremium(userRepo, ACTIVE_2);
    await addPremium(userRepo, LAPSED, -86_400_000);

    vi.useFakeTimers();
    try {
      const resultPromise = executor.execute(
        dm(OWNER_PHONE, "/global hola a todos")
      );

      await vi.runAllTimersAsync();
      const result = await resultPromise;

      expect(broadcastTo(transport).sort()).toEqual(
        [ACTIVE_1, ACTIVE_2].sort()
      );
      expect(result).toEqual({
        type: "text",
        content: formatGlobalBroadcastResult(2, 0),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  test("a send failure for one recipient is counted without aborting the rest of the broadcast", async () => {
    const { executor, userRepo, transport } = setup();
    await addActivePremium(userRepo, ACTIVE_1);
    await addActivePremium(userRepo, ACTIVE_2);
    // The first recipient is ACTIVE_1.
    transport.failNextSend("permanent");

    vi.useFakeTimers();
    try {
      const resultPromise = executor.execute(dm(OWNER_PHONE, "/global hola"));

      await vi.runAllTimersAsync();
      const result = await resultPromise;

      expect(broadcastTo(transport)).toEqual([ACTIVE_2]);
      expect(result).toEqual({
        type: "text",
        content: formatGlobalBroadcastResult(1, 1),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  test("the broadcast delay actually elapses between sends", async () => {
    const { executor, userRepo, transport } = setup();
    await addActivePremium(userRepo, ACTIVE_1);
    await addActivePremium(userRepo, ACTIVE_2);

    vi.useFakeTimers();
    try {
      const resultPromise = executor.execute(dm(OWNER_PHONE, "/global hola"));

      // Let the first send resolve and the pacing delay get scheduled.
      await vi.advanceTimersByTimeAsync(0);
      expect(broadcastTo(transport)).toEqual([ACTIVE_1]);

      // Just under the gap: the second send must not have happened yet.
      await vi.advanceTimersByTimeAsync(GLOBAL_BROADCAST_DELAY_MS - 1);
      expect(broadcastTo(transport)).toEqual([ACTIVE_1]);

      // Crossing the gap lets the second send proceed.
      await vi.advanceTimersByTimeAsync(1);
      expect(broadcastTo(transport)).toEqual([ACTIVE_1, ACTIVE_2]);

      const result = await resultPromise;
      expect(result).toEqual({
        type: "text",
        content: formatGlobalBroadcastResult(2, 0),
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
