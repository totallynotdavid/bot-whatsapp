import { text, tool, type Command, type Result } from "@bot-whatsapp/core";
import { z } from "zod";
import { isOpen } from "../../domain/attendance";
import { libraryOpenBy, MESSAGES } from "../../i18n/es";
import type { CommandDeps } from "../command-deps";

export function createStatusCommand(deps: CommandDeps): Command {
  const { attendance, log } = deps;

  async function describe(): Promise<Result> {
    try {
      const [opening, closing] = await Promise.all([
        attendance.latest("open"),
        attendance.latest("close"),
      ]);

      if (!opening || !isOpen(opening, closing)) {
        return { replies: [text(MESSAGES.libraryClosed)] };
      }

      const name = await attendance
        .librarianName(opening.managerNumber)
        .catch((error: unknown) => {
          log("warn", "Could not look up the librarian", {
            error: error instanceof Error ? error.message : String(error),
          });
          return null;
        });

      return {
        replies: [text(name ? libraryOpenBy(name) : MESSAGES.libraryOpen)],
      };
    } catch (error) {
      log("error", "Could not read the library status", {
        error: error instanceof Error ? error.message : String(error),
      });
      return { replies: [text(MESSAGES.statusFailed)], failed: true };
    }
  }

  return {
    name: "estado",
    tool: tool({
      effect: "read",
      description: "Indica si la biblioteca está abierta y quién la abrió.",
      input: z.object({}),
      args: () => [],
    }),
    run: describe,
  };
}
