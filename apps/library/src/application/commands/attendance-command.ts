import { text, type Command, type CommandInput } from "@risinghq/whatsapp";
import type { AttendanceAction } from "../../domain/attendance";
import { MESSAGES } from "../../i18n/es";
import type { CommandDeps } from "../command-deps";
import { senderPhone } from "../sender-phone";

const NAMES: Record<AttendanceAction, string> = {
  open: "abierto",
  close: "cerrado",
};

const CONFIRMATIONS: Record<AttendanceAction, string> = {
  open: MESSAGES.opened,
  close: MESSAGES.closed,
};

export function createAttendanceCommand(
  action: AttendanceAction,
  deps: CommandDeps
): Command {
  const { media, attendance, photos, log, now } = deps;

  return {
    name: NAMES[action],
    async run({ message, actor }: CommandInput) {
      if (message.media?.type !== "image") {
        return { replies: [text(MESSAGES.photoRequired)], failed: true };
      }

      try {
        const photo = await media.download(message.media);
        const phone = await senderPhone(actor);
        const imageUrl = await photos.upload(phone, photo.data);
        await attendance.record({
          action,
          managerNumber: phone,
          imageUrl,
          timestamp: now(),
        });

        return { replies: [text(CONFIRMATIONS[action])] };
      } catch (error) {
        log("error", "Could not register attendance", {
          action,
          messageId: message.ref.id,
          error: error instanceof Error ? error.message : String(error),
        });
        return { replies: [text(MESSAGES.problem)], failed: true };
      }
    },
  };
}
