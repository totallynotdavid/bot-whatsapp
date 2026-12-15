import { describe, expect, test } from "vitest";
import { toContent } from "../../src/baileys/outbound";

const image = (source: Buffer) =>
  toContent({ kind: "image", file: { source, mimeType: "image/png" } });

// A white 1x1 PNG.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC",
  "base64"
);

describe("images sent through Baileys", () => {
  test("carry a JPEG preview and their size", async () => {
    const content = await image(PIXEL);

    expect(content).toMatchObject({ width: 1, height: 1 });
    const preview = (content as { jpegThumbnail: string }).jpegThumbnail;
    expect(Buffer.from(preview, "base64").subarray(0, 2)).toEqual(
      Buffer.from([0xff, 0xd8])
    );
  });

  test("are still sent when no preview can be made", async () => {
    const content = await image(Buffer.from("not an image"));

    expect(content).toMatchObject({ jpegThumbnail: "" });
  });
});
