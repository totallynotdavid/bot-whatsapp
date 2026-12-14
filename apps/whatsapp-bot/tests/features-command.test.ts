import { beforeEach, describe, expect, test } from "vitest";
import { FeaturesCommand } from "../src/application/commands/features-command";
import { HelpCommand } from "../src/application/commands/help-command";
import { TexCommand } from "../src/application/commands/tex-command";
import type { LatexRenderer } from "../src/application/ports/latex-renderer";
import { TempFileStore } from "../src/infrastructure/storage/temp-file-store";
import { MESSAGES, formatFeatureDisabled } from "../src/i18n/es";
import { OWNER_PHONE, REGULAR_PHONE, inGroup, makeBot } from "./fixtures";

const GROUP_OWNER = "51911111111";
const GROUP_ID = "120363000000000001@g.us";

const fakeLatex: LatexRenderer = {
  async render() {
    throw new Error("not used");
  },
};

function setup() {
  return makeBot(({ features, groupRepo, executor }) => [
    new FeaturesCommand({ features, groups: groupRepo }),
    new HelpCommand({ executor, features }),
    new TexCommand({ latex: fakeLatex, tempFiles: new TempFileStore() }),
  ]);
}

describe("/features command and discovery filtering", () => {
  let ctx: ReturnType<typeof setup>;

  beforeEach(async () => {
    ctx = setup();
    await ctx.userService.grantPremium(GROUP_OWNER, 30);
    await ctx.groupRepo.registerOrReactivate(GROUP_ID, "Demo", GROUP_OWNER);
  });

  test("disabling a feature removes its command from /help and blocks execution", async () => {
    const offResult = await ctx.executor.execute(
      inGroup(GROUP_OWNER, GROUP_ID, "/features off tex")
    );
    expect(offResult?.type).toBe("text");

    const help = await ctx.executor.execute(
      inGroup(REGULAR_PHONE, GROUP_ID, "/help")
    );
    expect(help?.type).toBe("text");
    expect((help as { content: string }).content).not.toContain("/tex");

    const helpTex = await ctx.executor.execute(
      inGroup(REGULAR_PHONE, GROUP_ID, "/help tex")
    );
    expect(helpTex).toEqual({
      type: "error",
      userMessage: MESSAGES.errors.commandNotFound,
    });

    const texAttempt = await ctx.executor.execute(
      inGroup(REGULAR_PHONE, GROUP_ID, "/tex x^2")
    );
    expect(texAttempt).toEqual({
      type: "error",
      userMessage: formatFeatureDisabled("LaTeX"),
    });

    await ctx.executor.execute(
      inGroup(OWNER_PHONE, GROUP_ID, "/features on tex")
    );
    const helpAfter = await ctx.executor.execute(
      inGroup(REGULAR_PHONE, GROUP_ID, "/help")
    );
    expect((helpAfter as { content: string }).content).toContain("/tex");
  });

  test("regular members can view /features but cannot toggle them", async () => {
    const view = await ctx.executor.execute(
      inGroup(REGULAR_PHONE, GROUP_ID, "/features")
    );
    expect(view?.type).toBe("text");
    expect((view as { content: string }).content).toContain("sticker");

    const toggle = await ctx.executor.execute(
      inGroup(REGULAR_PHONE, GROUP_ID, "/features off tex")
    );
    expect(toggle).toEqual({
      type: "error",
      userMessage: MESSAGES.errors.featuresToggleNotAllowed,
    });
  });
});
