import { redactError, type Logger } from "@bot-whatsapp/whatsapp";

// Baileys accepts any object shaped like pino's Logger (see ILogger in
// @whiskeysockets/baileys/lib/Utils/logger); it is not exported from the
// package root, so this is structurally compatible rather than imported.
interface MinimalBaileysLogger {
  level: string;
  child(obj: Record<string, unknown>): MinimalBaileysLogger;
  trace(obj: unknown, msg?: string): void;
  debug(obj: unknown, msg?: string): void;
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

// Baileys' context objects carry message keys, contact ids and whole protocol
// nodes, message content included. Only its fixed text and the failing error's
// class are safe to write.
function describe(obj: unknown): Record<string, unknown> | undefined {
  if (typeof obj !== "object" || obj === null) return undefined;
  const { err, error } = obj as { err?: unknown; error?: unknown };
  const failure = err ?? error;
  return failure === undefined
    ? undefined
    : { errorType: redactError(failure) };
}

// Baileys' own pino logger is very verbose at info/debug; route only
// warnings and errors through the app's logger instead of letting it write
// straight to the console.
export function bridgeLibraryLogger(logger: Logger): MinimalBaileysLogger {
  const forward = (level: "warn" | "error", obj: unknown, msg?: string) => {
    const message =
      msg ?? (typeof obj === "string" ? obj : "baileys library log");
    logger(level, message, describe(obj));
  };
  const bridged: MinimalBaileysLogger = {
    level: "warn",
    child: () => bridged,
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: (obj, msg) => forward("warn", obj, msg),
    error: (obj, msg) => forward("error", obj, msg),
  };
  return bridged;
}
