import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { probeMedia } from "@bot-whatsapp/whatsapp/media";
import { describe, expect, test } from "vitest";
import { OpenAiTextToSpeech } from "../src/infrastructure/speech/openai-text-to-speech";
import { TempFileStore } from "../src/infrastructure/storage/temp-file-store";
import { loadTestConfig } from "./fixtures";

loadTestConfig();

const execFileAsync = promisify(execFile);

describe("OpenAiTextToSpeech", () => {
  test("posts to the OpenAI-compatible endpoint and produces mono 48 kHz Ogg/Opus", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openai-tts-test-"));
    try {
      const wavPath = join(dir, "sample.wav");
      await execFileAsync("ffmpeg", [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=520:duration=0.3",
        wavPath,
      ]);
      const sampleAudio = await readFile(wavPath);

      const requests: Array<{
        url: string;
        body: unknown;
        auth: string | null;
      }> = [];
      const fakeFetch: typeof fetch = (async (input, init) => {
        const headers = new Headers(init?.headers);
        requests.push({
          url: String(input),
          body: JSON.parse(String(init?.body)),
          auth: headers.get("authorization"),
        });
        return new Response(new Uint8Array(sampleAudio), { status: 200 });
      }) as typeof fetch;

      const tempFiles = new TempFileStore(dir);
      const tts = new OpenAiTextToSpeech(
        {
          apiUrl: "https://tts.example.test/v1/audio/speech",
          apiKey: "secret-key",
          model: "gpt-4o-mini-tts",
          defaultVoice: "alloy",
          fetchFn: fakeFetch,
        },
        tempFiles
      );

      expect(tts.isConfigured()).toBe(true);
      const outputPath = await tts.synthesize("Hola mundo", "nova");
      expect(requests).toEqual([
        {
          url: "https://tts.example.test/v1/audio/speech",
          body: {
            model: "gpt-4o-mini-tts",
            input: "Hola mundo",
            voice: "nova",
            response_format: "mp3",
          },
          auth: "Bearer secret-key",
        },
      ]);

      const probe = await probeMedia(outputPath);
      const audio = probe.streams.find((s) => s.codecType === "audio");
      expect(audio?.codecName).toBe("opus");
      expect(audio?.channels).toBe(1);
      expect(audio?.sampleRate).toBe(48000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
