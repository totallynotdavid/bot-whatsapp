import { createLogger, type LogLevel } from "@risinghq/whatsapp/logger";
import { getConfig } from "../../config";

export function log(
  level: LogLevel,
  message: string,
  metadata?: Record<string, unknown>
): void {
  createLogger(getConfig().LOG_LEVEL)(level, message, metadata);
}
