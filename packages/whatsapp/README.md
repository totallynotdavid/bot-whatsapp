# @risinghq/whatsapp

Build WhatsApp bots that do not depend on how messages travel. The bot core
talks to one transport contract. Baileys and Meta's Cloud API implement it.

The package ships TypeScript source and requires [Bun](https://bun.sh).

```sh
bun add @risinghq/whatsapp
```

| Import                           | Contents                               |
| -------------------------------- | -------------------------------------- |
| `@risinghq/whatsapp`             | Bot, commands, inbox, outbox           |
| `@risinghq/whatsapp/transport`   | Transport contract                     |
| `@risinghq/whatsapp/baileys`     | WhatsApp Web adapter                   |
| `@risinghq/whatsapp/cloud`       | Meta Cloud API adapter                 |
| `@risinghq/whatsapp/gateway`     | Serves a transport over signed HTTP    |
| `@risinghq/whatsapp/remote`      | Adapter for a gateway                  |
| `@risinghq/whatsapp/mcp`         | MCP endpoint                           |
| `@risinghq/whatsapp/fake`        | In-memory transport for tests          |
| `@risinghq/whatsapp/repl`        | Terminal chat against a fake transport |
| `@risinghq/whatsapp/testing`     | Contract tests for a transport, Vitest |
| `@risinghq/whatsapp/logger`      | Logger and redaction                   |
| `@risinghq/whatsapp/sqlite`      | SQLite database                        |
| `@risinghq/whatsapp/features`    | Per-group feature switches             |
| `@risinghq/whatsapp/moderation`  | Moderation guard                       |
| `@risinghq/whatsapp/media`       | ffmpeg stickers and audio              |
| `@risinghq/whatsapp/runtime`     | Bounded queue and rate limiter         |
| `@risinghq/whatsapp/timeout`     | Promise timeout                        |
| `@risinghq/whatsapp/terminal-qr` | QR code in the terminal                |

Install the peer dependency for what you import: `@whiskeysockets/baileys` 7.2.2
or later for `/baileys`, `@modelcontextprotocol/server` for `/mcp`, `vitest` for
`/testing`. Add `jimp` to set group pictures through `/baileys`.

Documentation: https://github.com/risinghq/whatsapp
