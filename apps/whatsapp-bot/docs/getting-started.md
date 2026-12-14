# Getting started

This page takes you from a clone to running the offline REPL or answering
`/help` in WhatsApp.

## Prerequisites

- [mise](https://mise.jdx.dev). `mise install` installs Bun, Node, and `ffmpeg`
  at the versions pinned in `mise.toml`.
- A phone with WhatsApp (only needed when running live instead of `--repl`).

## Steps

1. Clone and install:

   ```bash
   git clone https://github.com/totallynotdavid/bot-whatsapp
   cd bot-whatsapp
   mise install
   bun install --frozen-lockfile
   ```

2. Try the offline REPL without a phone or `.env`:

   ```bash
   OWNER_PHONE=51999999999 bun run repl
   ```

3. Or configure for WhatsApp:

   ```bash
   cp apps/whatsapp-bot/.env.example apps/whatsapp-bot/.env
   ```

   Edit `apps/whatsapp-bot/.env` and set `OWNER_PHONE` (your WhatsApp number,
   digits only). See [Configuration](configuration.md) for optional settings
   such as `DB_PATH` or `TTS_API_URL`.

4. Start the bot:

   ```bash
   cd apps/whatsapp-bot
   bun start
   ```

   Scan the QR code printed in the terminal under _Linked devices_. The session
   is saved in `.baileys_auth`, and SQLite state is created automatically in
   `DB_PATH`.
