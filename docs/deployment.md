# Deployment

Run either app (`apps/community` or `apps/library`) under a process supervisor
(`systemd`, `pm2`, or Docker) configured to restart on non-zero exit status:

```bash
cd apps/community
bun start
```

On first launch, scan the QR code printed to stdout in WhatsApp under Linked
devices. Session keys live in `BAILEYS_AUTH_DIR` (`.baileys_auth` by default)
and SQLite state lives at `DB_PATH` (`./data/community.sqlite` or
`./data/library.sqlite`). Back up both together if migrating hosts.

## Restarts and shutdown

- `SIGINT` or `SIGTERM` drains in-flight handlers and `BoundedQueue`, closes
  SQLite cleanly, disconnects Baileys, and exits `0`.
- Fatal session close events (`loggedOut` or `connectionReplaced`) trigger clean
  shutdown with exit code `1`.
- After `loggedOut`, Baileys clears saved credentials so the next start prints a
  new QR code. Reset credentials manually in `apps/community` with
  `bun run clean:session:dev`.
