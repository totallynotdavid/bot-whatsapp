import { existsSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { TexCommand } from "../src/application/commands/tex-command";
import type { CommandResult } from "../src/domain/command";
import {
  LatexCompileError,
  type LatexRenderer,
} from "../src/application/ports/latex-renderer";
import { TypstLatexRenderer } from "../src/infrastructure/latex/typst-latex-renderer";
import { TempFileStore } from "../src/infrastructure/storage/temp-file-store";
import { MESSAGES } from "../src/i18n/es";
import { REGULAR_PHONE, dm, makeBot } from "./fixtures";

const FAKE_PNG = Buffer.from("fake-png-bytes");

class FakeLatexRenderer implements LatexRenderer {
  readonly calls: string[] = [];
  failWith: Error | null = null;

  async render(latex: string): Promise<Buffer> {
    this.calls.push(latex);
    if (this.failWith) throw this.failWith;
    return FAKE_PNG;
  }
}

function setup() {
  const latex = new FakeLatexRenderer();
  const tempFiles = new TempFileStore();
  const bot = makeBot(() => [new TexCommand({ latex, tempFiles })]);
  return { ...bot, latex, tempFiles };
}

// The temp file a media result points at. It is gone once the reply is sent.
function imagePath(result: CommandResult | null): string {
  if (result?.type !== "media") throw new Error("Not a media result");
  return result.cleanupPath!;
}

describe("/tex command", () => {
  test("valid math is wrapped in align* and returns a media result", async () => {
    const { executor, latex, transport } = setup();

    const result = await executor.execute(
      dm(REGULAR_PHONE, String.raw`/tex \frac{1}{2} + x^2`)
    );

    expect(latex.calls).toEqual([
      String.raw`\begin{align*} \frac{1}{2} + x^2 \end{align*}`,
    ]);
    const filePath = imagePath(result);
    expect(result).toEqual({
      type: "media",
      content: { kind: "image", file: { source: filePath } },
      cleanupPath: filePath,
    });
    expect(filePath).toMatch(/\.png$/);
    expect(transport.sent[0]?.payload).toEqual(FAKE_PNG);
    expect(existsSync(filePath)).toBe(false);
  });

  test.each(["/tex", "/tex    "])(
    "empty or whitespace-only input %j is refused before the renderer runs",
    async (body) => {
      const { executor, latex } = setup();

      const result = await executor.execute(dm(REGULAR_PHONE, body));

      expect(result).toEqual({
        type: "error",
        userMessage: "Falta el código LaTeX.",
      });
      expect(latex.calls).toEqual([]);
    }
  );

  test("input over the length limit is refused before the renderer runs", async () => {
    const { executor, latex } = setup();

    const result = await executor.execute(
      dm(REGULAR_PHONE, `/tex ${"x".repeat(4001)}`)
    );

    expect(result).toEqual({
      type: "error",
      userMessage: "El código LaTeX es demasiado largo.",
    });
    expect(latex.calls).toEqual([]);
  });

  test("invalid LaTeX gives the LaTeX-specific error, not the internal error", async () => {
    const { executor, latex } = setup();
    latex.failWith = new LatexCompileError("unknown command: \\foo");

    const result = await executor.execute(
      dm(REGULAR_PHONE, String.raw`/tex \foo{x}`)
    );

    expect(result).toEqual({
      type: "error",
      userMessage: MESSAGES.errors.texCompileFailed,
    });
  });

  test("an infrastructure failure gives the internal-error reply", async () => {
    const { executor, latex } = setup();
    latex.failWith = new Error("compiler crashed");

    const result = await executor.execute(
      dm(REGULAR_PHONE, String.raw`/tex \frac{1}{2}`)
    );

    expect(result).toEqual({
      type: "error",
      userMessage: MESSAGES.errors.internalError,
    });
  });
});

// The environments a user may write inside the command's own align* wrapper
// are decided by what the renderer can typeset, so these run the real one.
describe("/tex environments, rendered for real", () => {
  const PNG_SIGNATURE = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  const { executor, transport } = makeBot(() => [
    new TexCommand({
      latex: new TypstLatexRenderer(),
      tempFiles: new TempFileStore(),
    }),
  ]);

  test.each([
    ["a matrix", String.raw`\begin{pmatrix} 1 & 0 \\ 0 & 1 \end{pmatrix}`],
    ["cases", String.raw`\begin{cases} 1 & x > 0 \\ 0 & x \le 0 \end{cases}`],
    ["a starred environment", String.raw`\begin{align*} x &= 1 \end{align*}`],
    [
      "an aligned block",
      String.raw`\begin{aligned} x &= 1 \\ y &= 2 \end{aligned}`,
    ],
  ])("%s renders to a PNG", async (_name, body) => {
    const result = await executor.execute(dm(REGULAR_PHONE, `/tex ${body}`));

    expect(result?.type).toBe("media");
    const image = transport.sent.at(-1)?.payload as Buffer;
    expect(image.subarray(0, 8)).toEqual(PNG_SIGNATURE);
  });

  test.each([
    ["document", String.raw`\begin{document} x \end{document}`],
    ["an uppercase environment", String.raw`\begin{ALIGN} x \end{ALIGN}`],
    [
      "an uppercase starred environment",
      String.raw`\begin{ALIGN*} x \end{ALIGN*}`,
    ],
    ["an unknown starred environment", String.raw`\begin{foo*} x \end{foo*}`],
  ])("%s gets the compile-error reply", async (_name, body) => {
    const result = await executor.execute(dm(REGULAR_PHONE, `/tex ${body}`));

    expect(result).toEqual({
      type: "error",
      userMessage: MESSAGES.errors.texCompileFailed,
    });
  });
});
