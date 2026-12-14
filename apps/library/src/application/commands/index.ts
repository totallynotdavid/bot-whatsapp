import type { Module } from "@bot-whatsapp/core";
import type { CommandDeps } from "../command-deps";
import { createAttendanceCommand } from "./attendance-command";
import { createReviewCommand } from "./review-command";
import { createStatusCommand } from "./status-command";

export function createLibraryModule(deps: CommandDeps): Module {
  return {
    name: "library",
    commands: [
      createAttendanceCommand("open", deps),
      createAttendanceCommand("close", deps),
      createStatusCommand(deps),
      createReviewCommand(deps),
    ],
  };
}
