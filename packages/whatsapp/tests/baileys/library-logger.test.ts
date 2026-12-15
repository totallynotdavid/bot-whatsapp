import { describe, expect, test } from "vitest";
import { bridgeLibraryLogger } from "../../src/baileys/library-logger";
import { recordingLogger } from "./fixtures";

describe("Baileys library log", () => {
  test("keeps the text and error class, not the ids or protocol node", () => {
    const { logger, entries } = recordingLogger();

    bridgeLibraryLogger(logger)
      .child({})
      .error(
        {
          error: new TypeError("bad node from 51999888777@s.whatsapp.net"),
          key: { remoteJid: "51999888777@s.whatsapp.net" },
          node: "<message><body>private text</body></message>",
        },
        "error in handling message"
      );

    const written = JSON.stringify(entries);
    expect(written).toContain("error in handling message");
    expect(written).toContain("TypeError");
    expect(written).not.toContain("51999888777");
    expect(written).not.toContain("private text");
  });
});
