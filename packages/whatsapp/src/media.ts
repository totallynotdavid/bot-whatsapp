import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const STICKER_MAX_STATIC_BYTES = 100 * 1024;
export const STICKER_MAX_ANIMATED_BYTES = 500 * 1024;
export const STICKER_MAX_SECONDS = 6;

const STICKER_FIT_FILTER =
  "scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1";

const STATIC_LADDER = [75, 55, 35] as const;
const ANIMATED_LADDER = [
  { fps: 15, quality: 60 },
  { fps: 12, quality: 45 },
  { fps: 10, quality: 30 },
  { fps: 8, quality: 20 },
] as const;

export class MediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaError";
  }
}

export interface MediaProbeStream {
  readonly codecType?: string;
  readonly codecName?: string;
  readonly width?: number;
  readonly height?: number;
  readonly channels?: number;
  readonly sampleRate?: number;
}

export interface MediaProbeResult {
  readonly formatName?: string;
  readonly durationSeconds?: number;
  readonly streams: MediaProbeStream[];
}

async function runBinary(
  binary: "ffmpeg" | "ffprobe",
  args: readonly string[]
): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execFileAsync(binary, [...args], {
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (error) {
    const details =
      error instanceof Error ? error.message : "Media command failed";
    throw new MediaError(`${binary} failed: ${details}`);
  }
}

async function withScratchDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "bot-whatsapp-media-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function materializeInput(
  dir: string,
  input: Buffer | string
): Promise<string> {
  if (typeof input === "string") return input;
  const inputPath = join(dir, "input");
  await writeFile(inputPath, input);
  return inputPath;
}

/**
 * Converts an image, GIF, or video into a 512x512 WebP sticker within
 * WhatsApp's byte-size ceilings using a progressive quality/fps ladder.
 */
export async function toSticker(
  input: Buffer | string,
  animated: boolean
): Promise<Buffer> {
  return withScratchDir(async (dir) => {
    const inputPath = await materializeInput(dir, input);
    const outputPath = join(dir, "sticker.webp");

    if (!animated) {
      for (const quality of STATIC_LADDER) {
        await runBinary("ffmpeg", [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          inputPath,
          "-vf",
          STICKER_FIT_FILTER,
          "-c:v",
          "libwebp",
          "-lossless",
          "0",
          "-q:v",
          String(quality),
          "-preset",
          "picture",
          "-an",
          "-frames:v",
          "1",
          outputPath,
        ]);
        const out = await readFile(outputPath);
        if (out.length <= STICKER_MAX_STATIC_BYTES) {
          return out;
        }
      }
      throw new MediaError(
        `Static sticker exceeds ${STICKER_MAX_STATIC_BYTES} bytes`
      );
    }

    for (const { fps, quality } of ANIMATED_LADDER) {
      await runBinary("ffmpeg", [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        inputPath,
        "-t",
        String(STICKER_MAX_SECONDS),
        "-vf",
        `${STICKER_FIT_FILTER},fps=${fps}`,
        "-c:v",
        "libwebp",
        "-lossless",
        "0",
        "-q:v",
        String(quality),
        "-loop",
        "0",
        "-preset",
        "default",
        "-an",
        outputPath,
      ]);
      const out = await readFile(outputPath);
      if (out.length <= STICKER_MAX_ANIMATED_BYTES) {
        return out;
      }
    }

    throw new MediaError(
      `Animated sticker exceeds ${STICKER_MAX_ANIMATED_BYTES} bytes`
    );
  });
}

/**
 * Encodes audio bytes to mono 48 kHz Ogg/Opus for WhatsApp voice notes.
 */
export async function toOggOpus(input: Buffer | string): Promise<Buffer> {
  return withScratchDir(async (dir) => {
    const inputPath = await materializeInput(dir, input);
    const outputPath = join(dir, "voice.ogg");

    await runBinary("ffmpeg", [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      inputPath,
      "-c:a",
      "libopus",
      "-ac",
      "1",
      "-ar",
      "48000",
      "-b:a",
      "64k",
      "-f",
      "ogg",
      outputPath,
    ]);

    return readFile(outputPath);
  });
}

/**
 * Probes media streams and format metadata using ffprobe.
 */
export async function probeMedia(
  input: Buffer | string
): Promise<MediaProbeResult> {
  return withScratchDir(async (dir) => {
    const inputPath = await materializeInput(dir, input);
    const { stdout } = await runBinary("ffprobe", [
      "-v",
      "error",
      "-show_format",
      "-show_streams",
      "-of",
      "json",
      inputPath,
    ]);

    const parsed = JSON.parse(stdout) as {
      format?: { format_name?: string; duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        channels?: number;
        sample_rate?: string;
      }>;
    };

    const duration = parsed.format?.duration
      ? Number(parsed.format.duration)
      : undefined;

    return {
      formatName: parsed.format?.format_name,
      durationSeconds: Number.isFinite(duration) ? duration : undefined,
      streams: (parsed.streams ?? []).map((stream) => ({
        codecType: stream.codec_type,
        codecName: stream.codec_name,
        width: stream.width,
        height: stream.height,
        channels: stream.channels,
        sampleRate: stream.sample_rate ? Number(stream.sample_rate) : undefined,
      })),
    };
  });
}
