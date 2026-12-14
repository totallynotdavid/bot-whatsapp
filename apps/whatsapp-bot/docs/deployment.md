# Deployment

Run the bot under any process supervisor (`systemd`, `pm2`, or Docker) that
restarts it on non-zero exits. There are no external database or Redis services
to manage.

```bash
cd apps/whatsapp-bot
bun start
```

On the first start, scan the QR code printed to stdout from WhatsApp under
_Linked devices_. Credentials are saved under `BAILEYS_AUTH_DIR`
(`.baileys_auth` by default) and SQLite state is stored at `DB_PATH`
(`./data/whatsapp-bot.sqlite` by default).

## Restarts and shutdown

- `SIGINT` or `SIGTERM` drains the receiver and in-process `BoundedQueue`,
  closes SQLite cleanly, disconnects Baileys, and exits `0`.
- When Baileys reports a fatal session close (`loggedOut` or
  `connectionReplaced`), the bot logs the event, runs the same clean shutdown,
  and exits `1`.
- After `loggedOut`, Baileys clears saved credentials so the next start prints a
  fresh QR code. To reset a session manually, run `bun run clean:session:dev` in
  `apps/whatsapp-bot`.
