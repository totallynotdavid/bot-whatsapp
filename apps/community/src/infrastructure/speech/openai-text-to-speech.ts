import { toOggOpus } from "@bot-whatsapp/whatsapp/media";
import { withTimeout } from "@bot-whatsapp/whatsapp/timeout";
import type { TempStore } from "../../application/ports/temp-store";
import type { TextToSpeech } from "../../application/ports/text-to-speech";
import { TIMEOUTS } from "../../config/constants";
import { retry } from "../../lib/resilience/retry";

export interface OpenAiTtsOptions {
  readonly apiUrl?: string;
  readonly apiKey?: string;
  readonly model: string;
  readonly defaultVoice: string;
  readonly fetchFn?: typeof fetch;
}

export class OpenAiTextToSpeech implements TextToSpeech {
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly options: OpenAiTtsOptions,
    private readonly tempFiles: Pick<TempStore, "saveBuffer">
  ) {
    this.fetchFn = options.fetchFn ?? fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.options.apiUrl);
  }

  async synthesize(
    text: string,
    voice?: string,
    signal?: AbortSignal
  ): Promise<string> {
    const apiUrl = this.options.apiUrl;
    if (!apiUrl) {
      throw new Error("TTS API URL is not configured");
    }

    const selectedVoice = voice || this.options.defaultVoice;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.options.apiKey) {
      headers["Authorization"] = `Bearer ${this.options.apiKey}`;
    }

    const audio = await retry(
      () =>
        withTimeout(
          async (callSignal) => {
            const response = await this.fetchFn(apiUrl, {
              method: "POST",
              headers,
              body: JSON.stringify({
                model: this.options.model,
                input: text,
                voice: selectedVoice,
                response_format: "mp3",
              }),
              signal: callSignal,
            });

            if (!response.ok) {
              throw new Error(
                `TTS request failed with status ${response.status}`
              );
            }

            const bytes = Buffer.from(await response.arrayBuffer());
            if (bytes.length === 0) {
              throw new Error("TTS endpoint returned empty audio");
            }
            return bytes;
          },
          TIMEOUTS.EXTERNAL_API_MS,
          "openai-tts",
          signal
        ),
      "openai-tts"
    );

    const ogg = await toOggOpus(audio);
    return this.tempFiles.saveBuffer(ogg, "ogg");
  }
}
