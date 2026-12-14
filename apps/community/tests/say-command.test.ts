import { describe, expect, test } from "vitest";
import { SayCommand } from "../src/application/commands/say-command";
import type { TextToSpeech } from "../src/application/ports/text-to-speech";
import { MESSAGES } from "../src/i18n/es";
import { REGULAR_PHONE, directChat, dm, makeBot, refIn } from "./fixtures";

const AUDIO_PATH = "/tmp/fake-voice-note.ogg";
const QUOTED = {
  ref: refIn(directChat(REGULAR_PHONE), "quoted-1"),
  text: "texto citado",
};

class FakeTextToSpeech implements TextToSpeech {
  readonly calls: { text: string; voice?: string }[] = [];
  configured = true;
  failing = false;

  isConfigured(): boolean {
    return this.configured;
  }

  async synthesize(text: string, voice?: string): Promise<string> {
    if (this.failing) throw new Error("simulated tts failure");
    this.calls.push({ text, voice });
    return AUDIO_PATH;
  }
}

function setup(defaultVoice = "alloy") {
  const speech = new FakeTextToSpeech();
  const bot = makeBot(() => [new SayCommand({ speech }, defaultVoice)]);
  return { ...bot, speech };
}

const USAGE = {
  type: "text",
  content: "Uso: /say [-voz] <texto> (o responde a un mensaje)",
};

function voiceNote(followUpText: string) {
  return {
    type: "media",
    content: { kind: "audio", file: { source: AUDIO_PATH }, voice: true },
    cleanupPath: AUDIO_PATH,
    followUpText,
  };
}

describe("/say command", () => {
  test("an explicit voice flag overrides the default voice", async () => {
    const { executor, speech } = setup();

    const result = await executor.execute(
      dm(REGULAR_PHONE, "/say -nova hola  mundo")
    );

    expect(speech.calls).toEqual([{ text: "hola mundo", voice: "nova" }]);
    expect(result).toEqual(voiceNote("Voz utilizada: nova"));
  });

  test("without a voice flag it uses the configured default voice", async () => {
    const { executor, speech } = setup("coral");

    const result = await executor.execute(
      dm(REGULAR_PHONE, "/say buenos días")
    );

    expect(speech.calls).toEqual([{ text: "buenos días", voice: "coral" }]);
    expect(result).toEqual(voiceNote("Voz utilizada: coral"));
  });

  test("with no arguments it speaks the quoted message", async () => {
    const { executor, speech } = setup();

    await executor.execute(
      dm(REGULAR_PHONE, "/say -echo", {
        quoted: QUOTED,
      })
    );

    expect(speech.calls).toEqual([{ text: "texto citado", voice: "echo" }]);
  });

  test("arguments win over a quoted message", async () => {
    const { executor, speech } = setup();

    await executor.execute(dm(REGULAR_PHONE, "/say hola", { quoted: QUOTED }));

    expect(speech.calls[0]!.text).toBe("hola");
  });

  test("text over 1000 characters is refused before any synthesis", async () => {
    const { executor, speech } = setup();

    const result = await executor.execute(
      dm(REGULAR_PHONE, `/say ${"a".repeat(1001)}`)
    );

    expect(result).toEqual({
      type: "error",
      userMessage: "Texto demasiado largo. Límite: 1000 caracteres.",
    });
    expect(speech.calls).toEqual([]);
  });

  test("without text or a quoted message it shows the usage", async () => {
    const { executor, speech } = setup();

    expect(await executor.execute(dm(REGULAR_PHONE, "/say"))).toEqual(USAGE);
    expect(await executor.execute(dm(REGULAR_PHONE, "/say -alloy"))).toEqual(
      USAGE
    );
    expect(speech.calls).toEqual([]);
  });

  test("when TTS is unconfigured it replies that the command is unavailable", async () => {
    const { executor, speech } = setup();
    speech.configured = false;

    const result = await executor.execute(dm(REGULAR_PHONE, "/say hola"));

    expect(result).toEqual({
      type: "error",
      userMessage: "El comando /say no está disponible en este momento.",
    });
    expect(speech.calls).toEqual([]);
  });

  test("a synthesis failure gives the internal-error reply", async () => {
    const { executor, speech } = setup();
    speech.failing = true;

    const result = await executor.execute(dm(REGULAR_PHONE, "/say hola"));

    expect(result).toEqual({
      type: "error",
      userMessage: MESSAGES.errors.internalError,
    });
  });
});
