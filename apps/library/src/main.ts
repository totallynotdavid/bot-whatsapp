import { setupGracefulShutdown } from "@bot-whatsapp/core";
import type { FakeTransport } from "@bot-whatsapp/transport/fake";
import { runRepl } from "@bot-whatsapp/transport/repl";
import { stop } from "./bootstrap/lifecycle";
import { run } from "./bootstrap/run";

try {
  const repl = process.argv.includes("--repl");
  const { container, log, shutdown } = await run({ repl });

  if (repl) {
    await runRepl({
      transport: container.transport as FakeTransport,
      defaultPhone: container.ownerPhone,
      isGroup: true,
      settle: () => container.bot.idle(),
    });
    await stop(container, log);
  } else {
    setupGracefulShutdown(shutdown);
  }
} catch (error) {
  console.error(
    JSON.stringify({
      level: "error",
      message: "Fatal startup error",
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    })
  );
  process.exit(1);
}
