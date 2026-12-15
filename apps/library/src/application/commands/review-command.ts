import { text, tool, type Command, type Reply } from "@risinghq/whatsapp";
import { z } from "zod";
import type { OpeningPhoto } from "../../domain/attendance";
import { MESSAGES, reviewPhotosFailed } from "../../i18n/es";
import type { CommandDeps } from "../command-deps";

function startOfDay(date: Date): Date {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return start;
}

function endOfDay(date: Date): Date {
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return end;
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "numeric",
    hour12: true,
  });
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createReviewCommand(deps: CommandDeps): Command {
  const { attendance, images, log, now } = deps;

  async function caption(opening: OpeningPhoto): Promise<string> {
    const name = await attendance
      .librarianName(opening.managerNumber)
      .catch((error: unknown) => {
        log("warn", "Could not look up the librarian", {
          error: describeError(error),
        });
        return null;
      });
    return `${name ?? opening.managerNumber}: ${formatTime(opening.timestamp)}`;
  }

  // A photo that cannot be sent is named to the group instead.
  async function photo(
    opening: OpeningPhoto,
    label: string
  ): Promise<Reply | null> {
    try {
      const image = await images.download(opening.imageUrl);
      return {
        content: {
          kind: "image",
          file: { source: image.filePath },
          caption: label,
        },
        fallback: { kind: "text", text: reviewPhotosFailed([label]) },
      };
    } catch (error) {
      log("error", "Could not read an opening photo", {
        imageUrl: opening.imageUrl,
        error: describeError(error),
      });
      return null;
    }
  }

  async function openingsToday(): Promise<OpeningPhoto[]> {
    const today = now();
    return attendance.openingsBetween(startOfDay(today), endOfDay(today));
  }

  return {
    name: "revisar",
    tool: tool({
      effect: "read",
      description: "Lista las aperturas de hoy con la hora de cada una.",
      input: z.object({}),
      args: () => [],
    }),
    async run() {
      let openings: OpeningPhoto[];
      try {
        openings = await openingsToday();
      } catch (error) {
        log("error", "Could not read today's openings", {
          error: describeError(error),
        });
        return { replies: [text(MESSAGES.reviewFailed)], failed: true };
      }

      if (openings.length === 0) {
        return { replies: [text(MESSAGES.nobodyOpened)] };
      }

      const replies: Reply[] = [];
      const unreadable: string[] = [];
      for (const opening of openings) {
        const label = await caption(opening);
        const reply = await photo(opening, label);
        if (reply) replies.push(reply);
        else unreadable.push(label);
      }

      if (unreadable.length === 0) return { replies };
      replies.push(text(reviewPhotosFailed(unreadable)));
      return { replies, failed: true };
    },
  };
}
