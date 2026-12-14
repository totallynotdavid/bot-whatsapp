# Getting started

Follow these steps to run the offline REPL or connect a WhatsApp account.

## Prerequisites

- [mise](https://mise.jdx.dev) (installs Bun, Node, and `ffmpeg` pinned in
  `mise.toml`).
- A phone with WhatsApp (only needed outside `--repl`).

## Steps

1. Clone and install:

   ```bash
   git clone https://github.com/totallynotdavid/bot-whatsapp
   cd bot-whatsapp
   mise install
   bun install --frozen-lockfile
   ```

2. Try either bot offline without `.env` or a phone:

   ```bash
   OWNER_PHONE=51999999999 bun run repl
   OWNER_PHONE=51999999999 bun run repl:library
   ```

3. Or configure for WhatsApp:

   ```bash
   cp apps/community/.env.example apps/community/.env
   ```

   Edit `apps/community/.env` and set `OWNER_PHONE` (10 to 15 digits without
   punctuation). See [Configuration](configuration.md) for optional variables.

4. Start the bot:

   ```bash
   cd apps/community
   bun start
   ```

   Scan the terminal QR code in WhatsApp under Linked devices. Auth credentials
   are saved in `BAILEYS_AUTH_DIR`, and SQLite state is created in `DB_PATH`.
