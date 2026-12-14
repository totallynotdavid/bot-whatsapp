import type { AttendanceAction } from "../../domain/attendance";
import type { Command, CommandReply } from "../../domain/command";
import type { Message } from "../../domain/message";
import { MESSAGES } from "../../i18n/es";
import type { CommandDeps } from "../command-deps";
import { sendText } from "../send";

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
  const { messaging, attendance, photos, log, now } = deps;

  async function register(message: Message): Promise<CommandReply> {
    if (message.media?.type !== "image") {
      return { text: MESSAGES.photoRequired, outcome: "failed" };
    }

    try {
      const media = await messaging.download(message.media);
      const imageUrl = await photos.upload(message.senderPhone, media.data);
      await attendance.record({
        action,
        managerNumber: message.senderPhone,
        imageUrl,
        timestamp: now(),
      });

      return { text: CONFIRMATIONS[action], outcome: "completed" };
    } catch (error) {
      log("error", "Could not register attendance", {
        action,
        messageId: message.ref.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return { text: MESSAGES.problem, outcome: "failed" };
    }
  }

  return {
    name: NAMES[action],
    async run(message) {
      const { text, outcome } = await register(message);
      await sendText(messaging, message.chat, text);
      return outcome;
    },
  };
}
