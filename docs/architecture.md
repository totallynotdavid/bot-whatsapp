# Architecture

The repository is a Bun workspace with one package, `@risinghq/whatsapp` under
`packages/whatsapp/`, and two runnable bots and a gateway under `apps/`. See
[Contributing](../.github/contributing.md) for lint and test workflows.

## Workspace layout

| Path                               | Holds                                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `packages/whatsapp/src/transport/` | The transport contract, its in-memory fake, the `--repl` loop and the shared contract tests.         |
| `packages/whatsapp/src/baileys/`   | The Baileys transport, with SQLite message persistence (`baileys_messages`).                         |
| `packages/whatsapp/src/cloud/`     | The Meta Cloud API transport: webhook handler and Graph calls. No app uses it yet.                   |
| `packages/whatsapp/src/gateway/`   | Serves a transport over signed HTTP, with a disk queue for events and sends.                         |
| `packages/whatsapp/src/remote/`    | The transport that talks to a gateway.                                                               |
| `packages/whatsapp/src/core/`      | Command dispatch, received-message dedupe, the persistent send queue and shutdown.                   |
| `packages/whatsapp/src/mcp/`       | The MCP endpoint over a bot's read tools and its send queue.                                         |
| `packages/whatsapp/src/*.ts`       | Logger, SQLite helper, feature registry, moderation guard, media converter and queue.                |
| `apps/community`                   | Community WhatsApp bot (`/sticker`, `/say`, `/tex`, `/kick`, `/warn`, `/features`, group gating).    |
| `apps/library`                     | Library attendance WhatsApp bot (`!abierto`, `!cerrado`, `!estado`, `!revisar`, HTTP notify server). |
| `apps/gateway`                     | Many linked accounts served to remote clients. See [Gateway](gateway.md).                            |

`src/transport/`, `src/core/` and the adapters import each other by relative
path. [`package.json`](../packages/whatsapp/package.json) lists the public
imports. Baileys, the MCP SDK and Vitest are optional peer dependencies, so a
bot installs only what it imports.

## Application layers

Both bots enforce three architecture rules checked by `bun run lint`
([`.oxlintrc.json`](../.oxlintrc.json)):

- `src/domain/` and `src/application/` import nothing from
  `src/infrastructure/`.
- `process.env` is read only inside `src/config/`.
- Only `src/bootstrap/container.ts` imports `@risinghq/whatsapp/baileys`.

| Directory                | Holds                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| `src/domain/`            | Pure domain entities and rules: users, ranks, commands, messages.                                     |
| `src/application/`       | Commands, the core module and hooks, feature definitions, and ports.                                  |
| `src/application/ports/` | Narrow interfaces for storage, temp files, job queue, TTS, and LaTeX rendering.                       |
| `src/infrastructure/`    | SQLite repositories, OpenAI-compatible TTS client, Typst renderer, local photo and temp storage.      |
| `src/presentation/`      | Maps `CommandResult` values to core replies.                                                          |
| `src/bootstrap/`         | `container.ts` wires live Baileys or `--repl` `FakeTransport`; `lifecycle.ts` manages clean shutdown. |
| `src/config/`            | Validates environment settings with `zod`.                                                            |
| `src/i18n/`              | Spanish user-facing replies (`es.ts`).                                                                |
| `src/lib/`               | Structured logging, a retry helper, and media validation.                                             |

[How it works](how-it-works.md) traces a message through these layers.

## Transport

[`Transport`](../packages/whatsapp/src/transport/index.ts) is the only way an
app reaches a chat network. Apps pass chats, users and messages around as refs
and never read an id. A send does not throw when the network refuses it: it
returns `sent`, `transient`, `permanent` or `ambiguous`. What only some networks
can do (reactions, groups, group management, edits, contacts, webhooks) is an
optional property of the transport. A `contact` event carries only the names the
backend reported, so an app merges it with what it already holds.

A [shared contract suite](../packages/whatsapp/src/transport/testing.ts) runs
against the fake, against `BaileysTransport` with a mocked socket, against
`CloudTransport` with a Graph API in memory and against `RemoteTransport` joined
to a gateway in memory.

A [gateway](gateway.md) puts the account and the bot on different machines. The
account's side runs `createGateway` over `BaileysTransport`. The bot's side runs
`createRemoteTransport`, which needs only `fetch` and `node:` APIs and no
database. [`wire.ts`](../packages/whatsapp/src/gateway/wire.ts) is what the two
share.

Apps identify users by phone number. WhatsApp addresses many groups by LID, an
opaque id. The Baileys transport finds the phone number in the message key or in
Baileys' LID mapping, and `contacts.phoneOf` also looks it up in the group's
member list
([`group-members.ts`](../packages/whatsapp/src/baileys/group-members.ts)).

A message marked `history` was sent before the device was linked. `Bot` skips
it, and the Baileys store does not keep it. Messages that arrived while the
process was offline are ordinary messages. The Baileys transport never reports
its own sends, so an `own-message` event means the account was used elsewhere.

Every log line is written by `createLogger`, which masks phone numbers in all
strings. The Baileys transport passes on only the library's message text and the
failing error's class, because its context objects hold ids and message content.

`packages/whatsapp/src/baileys/message-store.ts` caches recent messages in the
`baileys_messages` SQLite table (up to 2000 rows, preserving binary `Uint8Array`
keys) so reactions, quotes, and downloads work across process restarts.

### Cloud API

The app serves
[`CloudTransport.webhook`](../packages/whatsapp/src/cloud/transport.ts) on the
URL registered with Meta. It answers 200 only after the bot has taken every
event, so Meta delivers again after a failure or during shutdown. It reads only
the events of its own phone number. Subscribe the `messages` field, and
`smb_message_echoes` for what the business writes in its phone app.

A host that serves one webhook for many numbers uses `createWebhook` and
`parseWebhook` from `@risinghq/whatsapp/cloud` instead of one transport per
number. `createWebhook` checks the signature and the handshake. Its `take` finds
each number's channel and passes the body to `parseWebhook`.

The Cloud API limits what the transport can do:

- Chats are direct only, addressed by phone number. A sender known only by a
  business-scoped user id is skipped and logged.
- Free-form sends work for 24 hours after the person's last message. Outside it,
  send a template.
- A quoted message is a ref without its content, and media has no size until it
  is downloaded.
- A voice note must be Ogg Opus, which the transport does not convert.
- The Graph version defaults to `v26.0` and is an option.

## Core

[`Bot`](../packages/whatsapp/src/core/bot.ts) runs one channel: a transport, the
commands of its modules and its outbox. Both apps run on it.

- A command returns replies and never sends. `hooks` hold what an app decides
  around every command: which messages it hears, who may run what, and what it
  records.
- A message runs a command once. The bot records the message before the command
  starts, so a crash mid-command loses that command instead of repeating it.
- Every send goes through the [outbox](../packages/whatsapp/src/core/outbox.ts).
  Rows survive a restart, and one chat's rows leave in order. A transient
  failure is retried after 5 s, 30 s, 2 min and 10 min. An ambiguous one is
  retried once, because the message may already have arrived. On a final failure
  the outbox queues the request's `fallback`.
- A transport with a reply window refuses free-form sends to a chat that has not
  written within it.
- `drain()` stops intake and finishes running commands. Sends that must wait,
  and sends made afterwards, stay queued for the next start.
- A command can declare a [tool](../packages/whatsapp/src/core/tool.ts): its
  effect, a `zod` input schema and the arguments that input stands for. A
  `router` picks a tool for a direct message without the prefix, and the command
  runs through the same hooks as a typed one. The router is never offered a
  `moderate` tool, and group messages never reach it.
- [`createMcpEndpoint`](../packages/whatsapp/src/mcp/index.ts) serves the same
  tools over MCP. `bot.call` runs a `read` tool through the hooks' permission
  check and sends nothing. Sending is a separate scope with its own token. Only
  the library bot mounts it.

## Ports in `apps/community`

- `TypstLatexRenderer`
  ([`typst-latex-renderer.ts`](../apps/community/src/infrastructure/latex/typst-latex-renderer.ts)):
  renders LaTeX inside `align*` using Typst with the vendored `mitex` package.
- `OpenAiTextToSpeech`
  ([`openai-text-to-speech.ts`](../apps/community/src/infrastructure/speech/openai-text-to-speech.ts)):
  posts to `TTS_API_URL` and converts audio to mono 48 kHz Ogg/Opus via
  `toOggOpus`.
- `createAnthropicRouter`
  ([`anthropic-router.ts`](../apps/community/src/infrastructure/ai/anthropic-router.ts)):
  the core `router`, over the Anthropic Messages API.

Commands receive their required slice via `Pick<CommandDeps, ...>`
([`command-deps.ts`](../apps/community/src/application/command-deps.ts)).
