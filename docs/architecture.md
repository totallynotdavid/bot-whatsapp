# Architecture

The repository is a Bun workspace with shared packages under `packages/` and two
runnable bots under `apps/`. See [Contributing](../.github/contributing.md) for
lint and test workflows.

## Workspace layout

| Path                        | Holds                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------- |
| `packages/transport`        | The transport contract, its in-memory fake, the `--repl` loop and the shared contract tests.         |
| `packages/whatsapp-baileys` | The Baileys transport, with SQLite message persistence (`baileys_messages`).                         |
| `packages/whatsapp`         | Logger, SQLite helper, feature registry, moderation guard, media converter and queue.                |
| `apps/community`            | Community WhatsApp bot (`/sticker`, `/say`, `/tex`, `/kick`, `/warn`, `/features`, group gating).    |
| `apps/library`              | Library attendance WhatsApp bot (`!abierto`, `!cerrado`, `!estado`, `!revisar`, HTTP notify server). |

## Application layers

Both apps enforce three architecture rules checked by `bun run lint`
([`.oxlintrc.json`](../.oxlintrc.json)):

- `src/domain/` and `src/application/` import nothing from
  `src/infrastructure/`.
- `process.env` is read only inside `src/config/`.
- Only `src/bootstrap/container.ts` imports `@bot-whatsapp/whatsapp-baileys`.

| Directory                | Holds                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| `src/domain/`            | Pure domain entities and rules: users, ranks, commands, messages.                                     |
| `src/application/`       | Commands, executor, message handlers, feature definitions, and ports.                                 |
| `src/application/ports/` | Narrow interfaces for storage, temp files, job queue, TTS, and LaTeX rendering.                       |
| `src/infrastructure/`    | SQLite repositories, OpenAI-compatible TTS client, Typst renderer, local photo and temp storage.      |
| `src/presentation/`      | Maps `CommandResult` values to WhatsApp replies and reactions.                                        |
| `src/bootstrap/`         | `container.ts` wires live Baileys or `--repl` `FakeTransport`; `lifecycle.ts` manages clean shutdown. |
| `src/config/`            | Validates environment settings with `zod`.                                                            |
| `src/i18n/`              | Spanish user-facing replies (`es.ts`).                                                                |
| `src/lib/`               | Structured logging, retry/circuit-breaker helpers, and media validation.                              |

[How it works](how-it-works.md) traces a message through these layers.

## Transport

[`Transport`](../packages/transport/src/index.ts) is the only way an app reaches
a chat network. Apps pass chats, users and messages around as refs and never
read an id. A send does not throw when the network refuses it: it returns
`sent`, `transient`, `permanent` or `ambiguous`. What only some networks can do
(reactions, groups, edits, webhooks) is an optional property of the transport.

A [shared contract suite](../packages/transport/src/testing.ts) runs against the
fake and against `BaileysTransport` with a mocked socket.

Apps identify users by phone number. WhatsApp addresses many groups by LID, an
opaque id. The Baileys transport finds the phone number in the message key or in
Baileys' LID mapping, and `contacts.phoneOf` also looks it up in the group's
member list
([`group-members.ts`](../packages/whatsapp-baileys/src/group-members.ts)).

Every log line is written by `createLogger`, which masks phone numbers in all
strings. The Baileys transport passes on only the library's message text and the
failing error's class, because its context objects hold ids and message content.

`packages/whatsapp-baileys/src/message-store.ts` caches recent messages in the
`baileys_messages` SQLite table (up to 2000 rows, preserving binary `Uint8Array`
keys) so reactions, quotes, and downloads work across process restarts.

## Ports in `apps/community`

- `TypstLatexRenderer`
  ([`typst-latex-renderer.ts`](../apps/community/src/infrastructure/latex/typst-latex-renderer.ts)):
  renders LaTeX inside `align*` using Typst with the vendored `mitex` package.
- `OpenAiTextToSpeech`
  ([`openai-text-to-speech.ts`](../apps/community/src/infrastructure/speech/openai-text-to-speech.ts)):
  posts to `TTS_API_URL` and converts audio to mono 48 kHz Ogg/Opus via
  `toOggOpus`.

Commands receive their required slice via `Pick<CommandDeps, ...>`
([`command-deps.ts`](../apps/community/src/application/command-deps.ts)).
