import type { FeatureRegistry } from "@bot-whatsapp/whatsapp/features";
import type { toSticker } from "@bot-whatsapp/whatsapp/media";
import type { ModerationGuard } from "@bot-whatsapp/whatsapp/moderation";
import type { Messaging } from "./ports/messaging";
import type { GroupStore } from "./ports/group-store";
import type { JobQueue } from "./ports/job-queue";
import type { LatexRenderer } from "./ports/latex-renderer";
import type { TempStore } from "./ports/temp-store";
import type { TextToSpeech } from "./ports/text-to-speech";
import type { UserStore } from "./ports/user-store";
import type { CommandCatalog } from "./services/command-catalog";
import type { UserService } from "./services/user-service";

export interface CommandDeps {
  readonly messaging: Messaging;
  readonly toSticker: typeof toSticker;
  readonly groups: GroupStore;
  readonly users: UserStore;
  readonly userService: UserService;
  readonly tempFiles: TempStore;
  readonly jobs: JobQueue;
  readonly speech: TextToSpeech;
  readonly latex: LatexRenderer;
  readonly features: FeatureRegistry;
  readonly moderation: ModerationGuard;
  readonly catalog: Pick<CommandCatalog, "getHandler" | "getAllHandlers">;
  readonly defaultTtsVoice?: string;
}
