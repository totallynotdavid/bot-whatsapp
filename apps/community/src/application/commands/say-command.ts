import { BaseCommand } from "./base-command";
import type {
  CommandMetadata,
  CommandContext,
  CommandResult,
} from "../../domain/command";
import { Rank } from "../../domain/user";
import type { CommandDeps } from "../command-deps";
import { MESSAGES, formatSayVoiceUsed } from "../../i18n/es";

const MAX_TEXT_LENGTH = 1000;

export class SayCommand extends BaseCommand {
  readonly metadata: CommandMetadata = {
    name: "say",
    aliases: [],
    minRank: Rank.REGULAR,
    description: "Convierte texto en una nota de voz",
    usage: "say [-voz] <texto> (o responde a un mensaje)",
  };

  constructor(
    private readonly deps: Pick<CommandDeps, "speech">,
    private readonly defaultVoice = "alloy"
  ) {
    super();
  }

  async execute(context: CommandContext): Promise<CommandResult> {
    const [first = "", ...rest] = context.args;
    const voiceArg = first.startsWith("-") && first.length > 1 ? first : null;
    const words = voiceArg ? rest : context.args;
    const text = (words.join(" ") || context.message.quoted?.text || "").trim();

    if (!text) {
      return { type: "text", content: `Uso: /${this.metadata.usage}` };
    }

    if (!this.deps.speech.isConfigured()) {
      return { type: "error", userMessage: MESSAGES.errors.sayUnavailable };
    }

    if (text.length > MAX_TEXT_LENGTH) {
      return { type: "error", userMessage: MESSAGES.errors.sayTextTooLong };
    }

    const voice = voiceArg ? voiceArg.slice(1) : this.defaultVoice;
    const filePath = await this.deps.speech.synthesize(text, voice);

    return {
      type: "media",
      content: { kind: "audio", file: { source: filePath }, voice: true },
      cleanupPath: filePath,
      followUpText: formatSayVoiceUsed(voice),
    };
  }
}
