import { createShutdown, setupGracefulShutdown } from "@risinghq/whatsapp";
import { createLogger } from "@risinghq/whatsapp/logger";
import { buildHost } from "./bootstrap/container";
import { loadConfig } from "./config";

// A document may be 100 MB, which is a third larger as base64.
const MAX_BODY_BYTES = 140 * 1024 * 1024;
// The longest Bun allows. A large upload to WhatsApp takes minutes.
const IDLE_TIMEOUT_S = 255;

try {
  const config = loadConfig();
  const log = createLogger(config.LOG_LEVEL);
  const host = buildHost(config, log);

  // Listens before the sessions connect, so a pairing code can be read.
  const server = Bun.serve({
    hostname: config.HTTP_HOST,
    port: config.HTTP_PORT,
    maxRequestBodySize: MAX_BODY_BYTES,
    idleTimeout: IDLE_TIMEOUT_S,
    fetch: host.fetch,
  });
  setupGracefulShutdown(
    createShutdown(
      [
        ["deliver events", () => host.flush()],
        ["stop sessions", () => host.stop()],
        ["stop server", () => server.stop(true)],
      ],
      log
    )
  );

  await host.start();
} catch (error) {
  console.error(
    JSON.stringify({
      level: "error",
      message: "Fatal startup error",
      error: error instanceof Error ? error.message : String(error),
    })
  );
  process.exit(1);
}
