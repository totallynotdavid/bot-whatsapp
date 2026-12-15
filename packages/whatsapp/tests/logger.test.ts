import { afterEach, expect, test, vi } from "vitest";
import { createLogger } from "../src/logger";

afterEach(() => {
  vi.restoreAllMocks();
});

test("masks phone numbers anywhere in an entry and leaves message ids", () => {
  const output = vi.spyOn(console, "error").mockImplementation(() => {});

  createLogger("info")("error", "Send to 51999888777 failed", {
    messageId: "3EB0A1234567890F",
    userId: "51999888777:4@s.whatsapp.net",
    error: new Error("no session for 51999888777@lid"),
    nested: { numbers: ["+51999888777"] },
    durationMs: 12345678,
  });

  const entry = JSON.parse(String(output.mock.calls[0]?.[0]));
  expect(entry).toMatchObject({
    message: "Send to ***8777 failed",
    messageId: "3EB0A1234567890F",
    userId: "***8777:4@s.whatsapp.net",
    error: "no session for ***8777@lid",
    nested: { numbers: ["+***8777"] },
    durationMs: 12345678,
  });
});

test("drops entries below the minimum level", () => {
  const output = vi.spyOn(console, "log").mockImplementation(() => {});

  createLogger("warn")("info", "ignored");

  expect(output).not.toHaveBeenCalled();
});
