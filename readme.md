# WhatsAppBot

A modular TypeScript/Bun WhatsApp bot toolkit and two self-hosted example bots
backed by SQLite (`node:sqlite`, WAL mode) and `ffmpeg` — with zero external
infrastructure (no Supabase, no Redis, no headless Chrome).

## Try it offline

You need [mise](https://mise.jdx.dev) (installs Bun, Node, and `ffmpeg` at the
versions in `mise.toml`). No phone or database setup is needed to try the
offline REPL:

```bash
git clone https://github.com/totallynotdavid/bot-whatsapp
cd bot-whatsapp
mise install
bun install --frozen-lockfile

OWNER_PHONE=51999999999 bun run repl
```

```text
Offline REPL ready (:group [id], :dm, :user <phone>, :admin on|off, :quit)
/help
bot> 🤖 *Comandos del bot*
...
```

## Workspace layout

A Bun workspace with one lockfile and one set of checks (`bun run check`).

| Path                        | Holds                                                                                                                                                                      |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/whatsapp`         | Capability-split transport interfaces, SQLite opener, feature switches, moderation guardrails, media converters, bounded queue, rate limiter, fake transport, and REPL.    |
| `packages/whatsapp-baileys` | [Baileys](https://github.com/WhiskeySockets/Baileys) transport adapter with SQLite message persistence.                                                                    |
| `apps/whatsapp-bot`         | General-purpose Spanish bot: stickers (`/sticker`), OpenAI-compatible TTS (`/say`), LaTeX (`/tex`), moderation (`/kick`, `/warn`), per-chat `/features`, and group gating. |
| `apps/sumibot`              | [SumiBot](apps/sumibot/readme.md): library attendance example bot over SQLite, local photo storage, and an HTTP `/send-message` hook.                                      |

## Features

- **Capability-split transport seam (`@bot-whatsapp/whatsapp`):** Narrow
  contracts (`AddressMapper`, `TextSender`, `MediaSender`, `GroupModeration`,
  `MediaTransfer`, `SessionLifecycle`) plus `FakeTransport` and `runRepl`.
- **Zero-infra persistence:** `node:sqlite` in WAL mode stores users, groups,
  per-chat feature switches, moderation logs, and Baileys message history across
  restarts.
- **Stickers & audio (`@bot-whatsapp/whatsapp/media`):** Pure-`ffmpeg`
  progressive WebP ladder (100 KB static / 500 KB animated ceilings, 512x512
  transparent canvas) and mono 48 kHz Ogg/Opus voice-note encoding verified with
  `ffprobe`.
- **Single feature registry:** One definition drives execution, `/features`, and
  `/help` discovery.
- **Moderation guardrails:** Blocks self/bot removal, enforces warn-first
  windows and per-group daily removal caps, and logs every action in SQLite.

## Documentation

- [WhatsAppBot manual](apps/whatsapp-bot/docs/readme.md): setup, configuration,
  commands, deployment, and architecture.
- [SumiBot](apps/sumibot/readme.md): SQLite + local-storage example bot.
- [Contributing](.github/contributing.md): set up, check, and change the code.

## License

[MIT](LICENSE).
