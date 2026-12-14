# Architecture

This is the code map of `apps/whatsapp-bot`. `apps/sumibot` follows the same
layers and rules. The toolkit and transport packages in `packages/` are shared
by both apps. [Contributing](../../../.github/contributing.md) covers how to
change the code.

Three rules hold across the code. `bun run lint` fails when one breaks
(`overrides` in [`.oxlintrc.json`](../../../.oxlintrc.json)).

- `src/domain/` and `src/application/` import nothing from
  `src/infrastructure/`.
- `process.env` is read only under `src/config/`. Everything else receives
  validated config.
- Only `src/bootstrap/container.ts` names a transport adapter package
  (`@bot-whatsapp/whatsapp-baileys`). Nothing imports `@whiskeysockets/baileys`
  directly.

## Layers

| Directory                | Holds                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `src/domain/`            | Pure types and rules: users and ranks, commands, messages.                                                                 |
| `src/application/`       | Commands, command executor, message handler, feature definitions, and ports.                                               |
| `src/application/ports/` | Interfaces for storage, temp files, job queue, TTS, and LaTeX rendering.                                                   |
| `src/infrastructure/`    | Adapters implementing the ports: SQLite repositories, OpenAI-compatible TTS, Typst, temp file store.                       |
| `src/presentation/`      | Turns a `CommandResult` into a WhatsApp reply and reaction.                                                                |
| `src/bootstrap/`         | `container.ts` builds and wires everything (real Baileys or `--repl` `FakeTransport`). `lifecycle.ts` starts and stops it. |
| `src/config/`            | Reads the environment and validates it with zod.                                                                           |
| `src/i18n/`              | Every reply text the bot sends, in Spanish.                                                                                |
| `src/lib/`               | Logging, resilience helpers (retry), and media validation.                                                                 |

[How it works](how-it-works.md) follows a message through these layers.

## Core toolkit & WhatsApp transport

`@bot-whatsapp/whatsapp` defines capability-split interfaces (`AddressMapper`,
`TextSender`, `MediaSender`, `GroupModeration`, `MediaTransfer`,
`SessionLifecycle`) composed into `MessageSender` and `WhatsAppTransport`, plus
shared SQLite, feature registry, moderation guardrail, pure-`ffmpeg` media,
bounded queue, rate limiter, `FakeTransport`, and `runRepl` primitives.

`packages/whatsapp-baileys` implements `WhatsAppTransport` over
[Baileys](https://github.com/WhiskeySockets/Baileys). A single contract test
suite (`packages/whatsapp/src/testing.ts`) runs against both `FakeTransport` and
`BaileysTransport` (with the socket mocked).

### Baileys message store

Baileys cannot look a message up by id. Reacting to, quoting, or downloading
media from a message needs the adapter's own record of it.
`packages/whatsapp-baileys/src/message-store.ts` holds that record, persisted in
the `baileys_messages` SQLite table when given a `DatabaseSync` (capped at 2000
entries, round-tripping binary `Uint8Array` fields like `mediaKey`), so quotes,
reactions, and downloads survive process restarts.

## Ports

A port is an interface in `src/application/ports/`: `GroupStore`, `UserStore`,
`TempStore`, `JobQueue`, `TextToSpeech`, `LatexRenderer`. `MessageSender` lives
in `@bot-whatsapp/whatsapp`.

- `TypstLatexRenderer` (`src/infrastructure/latex/`) runs Typst with the
  vendored `mitex` package in-process, escaping input into one `mi("...")` call.
- `OpenAiTextToSpeech` (`src/infrastructure/speech/`) posts to any
  OpenAI-compatible `/audio/speech` endpoint and encodes output with
  `toOggOpus`.

## CommandDeps

`src/application/command-deps.ts` lists every dependency a command can use. Each
command types its constructor with only the slice it uses, such as
`Pick<CommandDeps, "sender" | "moderation">`.
