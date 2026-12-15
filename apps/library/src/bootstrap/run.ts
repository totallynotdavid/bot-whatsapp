import type { Shutdown } from "@risinghq/whatsapp";
import { createLogger, type Logger } from "@risinghq/whatsapp/logger";
import { loadConfig } from "../config";
import {
  buildContainer,
  type Container,
  type ContainerOverrides,
} from "./container";
import { createShutdown, start } from "./lifecycle";

export interface RunOptions extends ContainerOverrides {
  readonly env?: Record<string, string | undefined>;
}

export interface RunningBot {
  readonly container: Container;
  readonly log: Logger;
  readonly shutdown: Shutdown;
}

export async function run(options: RunOptions = {}): Promise<RunningBot> {
  const config = loadConfig(options.env);
  const log = createLogger(config.LOG_LEVEL);
  log("info", "Starting bot", { env: config.NODE_ENV });

  const container = await buildContainer(config, log, options);
  const shutdown = createShutdown(container, log);
  await start(container, log, shutdown, {
    startNotifyServer: !options.repl,
    notifyStart: !options.repl,
  });
  return { container, log, shutdown };
}
