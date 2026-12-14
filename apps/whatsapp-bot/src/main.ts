import { FakeTransport } from "@bot-whatsapp/whatsapp/fake";
import { runRepl } from "@bot-whatsapp/whatsapp/repl";
import { loadConfig } from "./config";
import { buildContainer, REPL_DEFAULT_GROUP_ID } from "./bootstrap/container";
import {
  createShutdown,
  setupGracefulShutdown,
  start,
  stop,
} from "./bootstrap/lifecycle";
import { log } from "./lib/logging/logger";

async function bootstrap(): Promise<void> {
  try {
    const repl = process.argv.includes("--repl");
    const config = loadConfig();

    if (repl) {
      const container = await buildContainer({ repl: true });
      const transport = container.transport as FakeTransport;
      await start(container, async () => {});
      await runRepl({
        transport,
        defaultChatId: REPL_DEFAULT_GROUP_ID,
        defaultUserId: config.OWNER_PHONE,
        isGroup: true,
      });
      await stop(container);
      return;
    }

    log("info", "Starting bot", { env: config.NODE_ENV });

    const container = await buildContainer();
    const shutdown = createShutdown(container);
    await start(container, shutdown);

    setupGracefulShutdown(shutdown);

    log("info", "Bot is ready", {
      commandPrefix: config.COMMAND_PREFIX,
    });
  } catch (error) {
    log("error", "Fatal startup error", {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    process.exit(1);
  }
}

void bootstrap();
