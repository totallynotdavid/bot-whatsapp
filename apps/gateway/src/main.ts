import { createShutdown, setupGracefulShutdown } from "@risinghq/whatsapp";
import { createLogger } from "@risinghq/whatsapp/logger";
import { buildContainer } from "./bootstrap/container";
import { loadConfig } from "./config";

// A document may be 100 MB, which is a third larger as base64.
const MAX_BODY_BYTES = 140 * 1024 * 1024;
// The longest Bun allows. A large upload to WhatsApp takes minutes.
const IDLE_TIMEOUT_S = 255;

try {
  const config = loadConfig();
  const log = createLogger(config.LOG_LEVEL);
  let ended = () => {};
  const { db, gateway } = await buildContainer(config, log, () => ended());

  // Listens before the account connects, so the pairing code can be read.
  const server = Bun.serve({
    hostname: config.HTTP_HOST,
    port: config.HTTP_PORT,
    maxRequestBodySize: MAX_BODY_BYTES,
    idleTimeout: IDLE_TIMEOUT_S,
    fetch: gateway.fetch,
  });
  const shutdown = createShutdown(
    [
      ["deliver events", () => gateway.flush()],
      ["stop gateway", () => gateway.stop()],
      ["stop server", () => server.stop(true)],
      ["close database", () => db.close()],
    ],
    log
  );
  setupGracefulShutdown(shutdown);
  // The supervisor restarts the process, which then links anew.
  ended = () => shutdown(1);

  await gateway.start();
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
