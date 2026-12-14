export type LogLevel = "debug" | "info" | "warn" | "error";

// The logging shape adapters accept through their options, so a swapped-in
// adapter logs the same way the app's own code does instead of writing to
// the console directly.
export type Logger = (
  level: LogLevel,
  message: string,
  metadata?: Record<string, unknown>
) => void;

const LOG_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

// A run of digits long enough to be a phone number and not part of a longer
// token, so hexadecimal message ids stay readable.
const PHONE_NUMBER = /(?<![A-Za-z0-9])\d{7,}(?![A-Za-z0-9])/g;

// Errors serialise to {} on their own, so their message is written instead.
function maskLogValue(_key: string, value: unknown): unknown {
  const written = value instanceof Error ? value.message : value;
  return typeof written === "string"
    ? written.replace(PHONE_NUMBER, redactPhone)
    : written;
}

// Writes one JSON line per entry. Every string in it has its phone numbers
// masked here, so callers pass ids as they have them.
export function createLogger(minLevel: LogLevel): Logger {
  return (level, message, metadata) => {
    if (LOG_PRIORITY[level] < LOG_PRIORITY[minLevel]) return;
    const serialized = JSON.stringify(
      { timestamp: new Date().toISOString(), level, message, ...metadata },
      maskLogValue
    );
    if (level === "error") console.error(serialized);
    else console.log(serialized);
  };
}

// Used when an adapter is built without a logger (e.g. a package's own
// tests, or standalone use outside the app).
export const consoleLogger: Logger = createLogger("debug");

// Masks a phone number or JID so logs and owner alerts keep at most the last
// four digits.
export function redactPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `***${digits.slice(-4)}`;
}

// Extracts an error name/code without quoting arbitrary error messages that
// could echo user input or credentials.
export function redactError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" || typeof code === "number"
      ? `${error.name} (${String(code)})`
      : error.name;
  }
  return typeof error;
}

// Receives the payload of a pairing QR code. The payload is a credential:
// whoever scans it links their WhatsApp to the bot, so an adapter never
// logs it and only hands it to this callback.
export type QrHandler = (qr: string) => void;

// A failing handler must not break the connection it is watching. Only the
// error's class is logged: its message could quote the payload.
export function deliverQr(
  qr: string,
  onQr: QrHandler | undefined,
  logger: Logger
): void {
  try {
    onQr?.(qr);
  } catch (error) {
    logger("error", "Could not show the QR code", {
      event: "whatsapp_qr_failed",
      errorType: error instanceof Error ? error.name : typeof error,
    });
  }
}
