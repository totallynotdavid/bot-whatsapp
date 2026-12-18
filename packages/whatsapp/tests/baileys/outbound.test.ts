import { describe, expect, test } from "vitest";
import { toContent } from "../../src/baileys/outbound";

const image = (source: Buffer) =>
  toContent({ kind: "image", file: { source, mimeType: "image/png" } });

// A white 1x1 PNG.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC",
  "base64"
);

// One second of 8 kHz silence as 16-bit mono WAV.
function silence(): Buffer {
  const samples = 8000;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples * 2, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples * 2, 40);
  return Buffer.concat([header, Buffer.alloc(samples * 2)]);
}

describe("voice notes sent through Baileys", () => {
  test("are converted to Ogg/Opus and sent as push-to-talk", async () => {
    const content = (await toContent({
      kind: "audio",
      voice: true,
      file: { source: silence(), mimeType: "audio/wav" },
    })) as { audio: Buffer; mimetype: string; ptt: boolean };

    expect(content.ptt).toBe(true);
    expect(content.mimetype).toBe("audio/ogg; codecs=opus");
    expect(content.audio.subarray(0, 4).toString()).toBe("OggS");
  });
});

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
