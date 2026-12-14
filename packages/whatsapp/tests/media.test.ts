import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import {
  probeMedia,
  STICKER_MAX_ANIMATED_BYTES,
  STICKER_MAX_STATIC_BYTES,
  toOggOpus,
  toSticker,
} from "../src/media";

const execFileAsync = promisify(execFile);

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

describe("media converters", () => {
  test("toSticker encodes a static image as 512x512 WebP within the byte ceiling", async () => {
    const webp = await toSticker(PNG_1X1, false);
    expect(webp.toString("ascii", 0, 4)).toBe("RIFF");
    expect(webp.toString("ascii", 8, 12)).toBe("WEBP");
    expect(webp.length).toBeLessThanOrEqual(STICKER_MAX_STATIC_BYTES);

    const probe = await probeMedia(webp);
    const video = probe.streams.find((s) => s.codecType === "video");
    expect(video?.codecName).toBe("webp");
    expect(video?.width).toBe(512);
    expect(video?.height).toBe(512);
  });

  test("toSticker encodes an animated MP4 as animated WebP within the byte ceiling", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bot-whatsapp-media-test-"));
    try {
      const mp4Path = join(dir, "sample.mp4");
      await execFileAsync("ffmpeg", [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=320x240:d=1",
        "-pix_fmt",
        "yuv420p",
        mp4Path,
      ]);

      const webp = await toSticker(mp4Path, true);
      expect(webp.toString("ascii", 0, 4)).toBe("RIFF");
      expect(webp.toString("ascii", 8, 12)).toBe("WEBP");
      expect(webp.length).toBeLessThanOrEqual(STICKER_MAX_ANIMATED_BYTES);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("toOggOpus produces mono 48 kHz Ogg/Opus verified by ffprobe", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bot-whatsapp-audio-test-"));
    try {
      const wavPath = join(dir, "tone.wav");
      await execFileAsync("ffmpeg", [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=0.4",
        wavPath,
      ]);

      const ogg = await toOggOpus(wavPath);
      expect(ogg.toString("ascii", 0, 4)).toBe("OggS");

      const probe = await probeMedia(ogg);
      const audio = probe.streams.find((s) => s.codecType === "audio");
      expect(audio?.codecName).toBe("opus");
      expect(audio?.channels).toBe(1);
      expect(audio?.sampleRate).toBe(48000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
