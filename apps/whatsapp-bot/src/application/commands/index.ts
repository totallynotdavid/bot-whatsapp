import type { CommandHandler } from "../../domain/command";
import type { CommandDeps } from "../command-deps";
import { AddGroupCommand } from "./addgroup-command";
import { BotCommand } from "./bot-command";
import { FeaturesCommand } from "./features-command";
import { GlobalCommand } from "./global-command";
import { HelpCommand } from "./help-command";
import { KickCommand } from "./kick-command";
import { PremiumCommand } from "./premium-command";
import { SayCommand } from "./say-command";
import { StickerCommand } from "./sticker-command";
import { SubscriptionCommand } from "./subscription-command";
import { TexCommand } from "./tex-command";
import { WarnCommand } from "./warn-command";

export function createCommands(deps: CommandDeps): CommandHandler[] {
  return [
    new HelpCommand(deps),
    new StickerCommand(deps),
    new KickCommand(deps),
    new WarnCommand(deps),
    new PremiumCommand(deps),
    new AddGroupCommand(deps),
    new BotCommand(deps),
    new FeaturesCommand(deps),
    new SubscriptionCommand(deps),
    new GlobalCommand(deps),
    new SayCommand(deps, deps.defaultTtsVoice),
    new TexCommand(deps),
  ];
}
