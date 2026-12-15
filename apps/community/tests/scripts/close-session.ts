import { FakeTransport } from "@risinghq/whatsapp/fake";
import { Bot, setupGracefulShutdown } from "@risinghq/whatsapp";
import { openDatabase } from "@risinghq/whatsapp/sqlite";
import { createShutdown, start } from "../../src/bootstrap/lifecycle";
import { log } from "../../src/lib/logging/logger";
import { loadTestConfig } from "../fixtures";

loadTestConfig();

const step = (name: string) => async () => {
  console.log(`step:${name}`);
};

const transport = new FakeTransport();
const bot = new Bot({
  transport,
  db: openDatabase(":memory:"),
  log,
  prefix: "/",
  modules: [],
});

const targets = {
  bot: { start: bot.start.bind(bot), drain: step("bot") },
  db: {
    close: () => {
      console.log("step:database");
    },
  },
  jobQueue: { drain: step("queue"), stop: step("late jobs") },
  transport: Object.assign(transport, {
    stopReceiving: step("receiver"),
    stop: step("transport"),
  }),
};

const shutdown = createShutdown(targets);
await start(targets, shutdown);
setupGracefulShutdown(shutdown);

for (const trigger of process.argv.slice(2)) {
  if (trigger === "close") void transport.endSession("logged out");
  else process.emit("SIGTERM");
}

setTimeout(() => process.exit(0), 5000);
