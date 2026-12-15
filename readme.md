# whatsapp

A self-hosted TypeScript and Bun toolkit for WhatsApp bots: one package,
`@risinghq/whatsapp`, two runnable bots (`apps/community` and `apps/library`)
backed by SQLite (`node:sqlite`) and `ffmpeg`, and a [gateway](docs/gateway.md)
for a bot that runs on another machine. They connect through WhatsApp Web as a
linked device via Baileys.

## Install and try offline

Install the toolchain with [mise](https://mise.jdx.dev) (Bun, Node, and
`ffmpeg`), install dependencies, and start the offline REPL:

```bash
git clone https://github.com/risinghq/whatsapp
cd whatsapp
mise install
bun install --frozen-lockfile

OWNER_PHONE=51999999999 bun run repl
```

```text
Offline REPL ready (:group [id], :dm, :user <phone>, :admin on|off, :quit)
/help
bot> 🤖 *Comandos del bot*
```

Run the library attendance bot offline with
`OWNER_PHONE=51999999999 bun run repl:library`.

## Features

- **Transport contract (`@risinghq/whatsapp/transport`):** One interface for a
  chat network, with optional capabilities, `FakeTransport`, and `runRepl`.
- **Core (`@risinghq/whatsapp`):** Command dispatch, message dedupe, and a
  persistent send queue with retries.
- **Baileys adapter (`@risinghq/whatsapp/baileys`):** WhatsApp Web socket
  transport with persistent SQLite message storage (`baileys_messages`).
- **Cloud API adapter (`@risinghq/whatsapp/cloud`):** Meta's official API, with
  a signed webhook handler. No app uses it yet.
- **Gateway adapters (`@risinghq/whatsapp/gateway`, `/remote`):** Serve a linked
  account over signed HTTP, and use it from another machine as a transport.
  `@risinghq/whatsapp/wire` holds the wire types, the event signature check and
  the JSON codec for a client that cannot load Baileys, such as a Worker.
- **Community bot (`apps/community`):** Stickers (`/sticker`), OpenAI-compatible
  TTS voice notes (`/say`), LaTeX math rendering (`/tex`), moderation (`/kick`,
  `/warn`), per-chat `/features`, and group gating. With an API key, direct
  messages can ask for these in plain language.
- **Library bot (`apps/library`):** Spanish attendance logging (`!abierto`,
  `!cerrado`, `!estado`, `!revisar`) with local photo storage, an HTTP
  `POST /send-message` hook and an MCP endpoint.
- **Pure-`ffmpeg` media (`@risinghq/whatsapp/media`):** Progressive 512x512 WebP
  sticker ladder (100 KB static, 500 KB and 6s animated ceilings) and mono 48
  kHz Ogg/Opus voice-note encoding.
- **Moderation guardrails:** Hard blocks on removing the bot or caller,
  warn-first windows, per-group daily kick caps, and SQLite audit logging.

## More

- [Manual](docs/readme.md): setup, configuration, commands, and architecture.
- [Contributing](.github/contributing.md): set up, check, and change the code.

## License

[MIT](LICENSE).
