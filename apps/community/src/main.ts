import { setupGracefulShutdown } from "@bot-whatsapp/core";
import { FakeTransport } from "@bot-whatsapp/transport/fake";
import { runRepl } from "@bot-whatsapp/transport/repl";
import { loadConfig } from "./config";
import { buildContainer } from "./bootstrap/container";
import { createShutdown, start, stop } from "./bootstrap/lifecycle";
import { log } from "./lib/logging/logger";

async function bootstrap(): Promise<void> {
  try {
    const repl = process.argv.includes("--repl");
    const config = loadConfig();

    if (repl) {
      const container = await buildContainer({ repl: true });
      const transport = container.transport as FakeTransport;
      await start(container, () => {});
      await runRepl({
        transport,
        group: transport.groupChat("repl"),
        defaultPhone: config.OWNER_PHONE,
        isGroup: true,
        settle: () => container.bot.idle(),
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
