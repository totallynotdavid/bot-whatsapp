import { beforeEach, describe, expect, test } from "vitest";
import { KickCommand } from "../src/application/commands/kick-command";
import { WarnCommand } from "../src/application/commands/warn-command";
import {
  MESSAGES,
  formatModerationDailyCap,
  formatModerationWarned,
} from "../src/i18n/es";
import {
  BOT_SELF_PHONE,
  OWNER_PHONE,
  REGULAR_PHONE,
  dm,
  inGroup,
  makeBot,
} from "./fixtures";

const PREMIUM_PHONE = "51911111111";
const GROUP_ADMIN = "51977777777";
const VICTIM = "51944444444";
const VICTIM_2 = "51944444445";
const VICTIM_3 = "51944444446";
const BYSTANDER = "51955555555";
const GROUP_ID = "120363000000000001@g.us";

const NOT_ADMIN = {
  type: "error",
  userMessage: MESSAGES.errors.kickAdminOnly,
};
const KICKED = { type: "text", content: MESSAGES.success.userKicked };

function setup() {
  const bot = makeBot(({ sender, moderation }) => [
    new KickCommand({ sender, moderation }),
    new WarnCommand({ sender, moderation }),
  ]);
  bot.sender.groupMembers.set(
    GROUP_ID,
    new Set([
      OWNER_PHONE,
      REGULAR_PHONE,
      PREMIUM_PHONE,
      GROUP_ADMIN,
      VICTIM,
      VICTIM_2,
      VICTIM_3,
      BYSTANDER,
      BOT_SELF_PHONE,
    ])
  );
  bot.sender.groupAdmins.set(GROUP_ID, new Set([GROUP_ADMIN]));
  return bot;
}

describe("/kick and /warn moderation guardrails", () => {
  let ctx: ReturnType<typeof setup>;

  beforeEach(async () => {
    ctx = setup();
    await ctx.userService.grantPremium(PREMIUM_PHONE, 30);
  });

  const members = () => ctx.sender.groupMembers.get(GROUP_ID)!;

  test.each([
    ["regular", REGULAR_PHONE],
    ["premium", PREMIUM_PHONE],
  ])(
    "a %s member who is not a group admin is rejected and nobody is removed",
    async (_rank, phone) => {
      const result = await ctx.executor.execute(
        inGroup(phone, GROUP_ID, "/kick", { mentionedUserIds: [VICTIM] })
      );

      expect(result).toEqual(NOT_ADMIN);
      expect(members().has(VICTIM)).toBe(true);
    }
  );

  test("first kick warns, and a second kick removes the member and writes the audit log", async () => {
    const first = await ctx.executor.execute(
      inGroup(GROUP_ADMIN, GROUP_ID, "/kick @victim", {
        mentionedUserIds: [VICTIM],
      })
    );
    expect(first).toEqual({
      type: "text",
      content: formatModerationWarned(1),
    });
    expect(members().has(VICTIM)).toBe(true);

    const second = await ctx.executor.execute(
      inGroup(GROUP_ADMIN, GROUP_ID, "/kick @victim", {
        mentionedUserIds: [VICTIM],
      })
    );
    expect(second).toEqual(KICKED);
    expect(members().has(VICTIM)).toBe(false);
    expect(members().has(BYSTANDER)).toBe(true);

    expect(ctx.moderation.listLog(GROUP_ID).map((e) => e.outcome)).toEqual([
      "kicked",
      "warned",
    ]);
  });

  test("an explicit /warn allows the next /kick to remove at once", async () => {
    const warnResult = await ctx.executor.execute(
      inGroup(GROUP_ADMIN, GROUP_ID, "/warn @victim spam", {
        mentionedUserIds: [VICTIM],
      })
    );
    expect(warnResult).toEqual({
      type: "text",
      content: formatModerationWarned(1),
    });

    const kickResult = await ctx.executor.execute(
      inGroup(GROUP_ADMIN, GROUP_ID, "/ban", {
        quotedMessageId: "quoted-1",
        quotedUserId: VICTIM,
      })
    );
    expect(kickResult).toEqual(KICKED);
    expect(members().has(VICTIM)).toBe(false);
  });

  test("refuses removing the bot itself or the caller", async () => {
    const botKick = await ctx.executor.execute(
      inGroup(GROUP_ADMIN, GROUP_ID, "/kick", {
        mentionedUserIds: [BOT_SELF_PHONE],
      })
    );
    expect(botKick).toEqual({
      type: "error",
      userMessage: MESSAGES.errors.moderationBotRefused,
    });

    const selfKick = await ctx.executor.execute(
      inGroup(GROUP_ADMIN, GROUP_ID, "/kick", {
        mentionedUserIds: [GROUP_ADMIN],
      })
    );
    expect(selfKick).toEqual({
      type: "error",
      userMessage: MESSAGES.errors.moderationSelfRefused,
    });
    expect(members().has(BOT_SELF_PHONE)).toBe(true);
    expect(members().has(GROUP_ADMIN)).toBe(true);
  });

  test("enforces the per-group daily removal cap", async () => {
    ctx.moderation.updateSettings(GROUP_ID, { warnFirst: false, maxPerDay: 2 });

    expect(
      await ctx.executor.execute(
        inGroup(OWNER_PHONE, GROUP_ID, "/kick", { mentionedUserIds: [VICTIM] })
      )
    ).toEqual(KICKED);
    expect(
      await ctx.executor.execute(
        inGroup(OWNER_PHONE, GROUP_ID, "/kick", {
          mentionedUserIds: [VICTIM_2],
        })
      )
    ).toEqual(KICKED);

    const third = await ctx.executor.execute(
      inGroup(OWNER_PHONE, GROUP_ID, "/kick", {
        mentionedUserIds: [VICTIM_3],
      })
    );
    expect(third).toEqual({
      type: "error",
      userMessage: formatModerationDailyCap(2),
    });
    expect(members().has(VICTIM_3)).toBe(true);
  });

  test("admin status in one group gives no power in another", async () => {
    const otherGroup = "120363000000000002@g.us";
    ctx.sender.groupMembers.set(otherGroup, new Set([GROUP_ADMIN, VICTIM]));

    const result = await ctx.executor.execute(
      inGroup(GROUP_ADMIN, otherGroup, "/kick", {
        mentionedUserIds: [VICTIM],
      })
    );

    expect(result).toEqual(NOT_ADMIN);
    expect(ctx.sender.groupMembers.get(otherGroup)!.has(VICTIM)).toBe(true);
  });

  test("a failed removal is reported to the user and logged as failed", async () => {
    ctx.moderation.updateSettings(GROUP_ID, { warnFirst: false });
    const outsider = "51966666666";

    const result = await ctx.executor.execute(
      inGroup(GROUP_ADMIN, GROUP_ID, "/kick", {
        mentionedUserIds: [outsider],
      })
    );

    expect(result).toEqual({
      type: "error",
      userMessage:
        "No pude expulsar al usuario. Verifica que el bot sea administrador.",
    });
    expect(ctx.moderation.listLog(GROUP_ID)[0]?.outcome).toBe("failed");
  });

  test("outside a group it is rejected", async () => {
    const result = await ctx.executor.execute(
      dm(OWNER_PHONE, "/kick", { mentionedUserIds: [VICTIM] })
    );

    expect(result).toEqual({
      type: "error",
      userMessage: MESSAGES.errors.groupOnly,
    });
  });
});
