# Library bot

`apps/library` (`@bot-whatsapp/library`) is a Spanish WhatsApp attendance bot
for a library. It tracks daily openings and closings in SQLite, saves
verification photos on local disk under `PHOTOS_DIR`, and exposes a loopback
HTTP endpoint for external alerts. It answers in groups only.

## Start

Offline REPL without WhatsApp credentials:

```bash
OWNER_PHONE=51999999999 bun run repl:library
```

Live WhatsApp run:

```bash
cp apps/library/.env.example apps/library/.env
# Edit apps/library/.env and set OWNER_PHONE
cd apps/library
bun start
```

## Commands

| Command    | Does                                                                |
| ---------- | ------------------------------------------------------------------- |
| `!abierto` | Logs library opening with an attached photo stored in `PHOTOS_DIR`. |
| `!cerrado` | Logs library closing with an attached photo stored in `PHOTOS_DIR`. |
| `!estado`  | Reports whether the library is open based on the latest record.     |
| `!revisar` | Sends all opening photos recorded today from `PHOTOS_DIR`.          |

`LocalPhotoReader` rejects relative traversal or absolute paths outside
`PHOTOS_DIR`.

## Notify HTTP endpoint

`apps/library` listens on `http://${HTTP_HOST}:${HTTP_PORT}/send-message`:

```bash
curl -X POST http://127.0.0.1:6000/send-message \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer <NOTIFY_TOKEN>' \
  -d '{"text": "Hola", "recipientNumber": "51999999999"}'
```

When `NOTIFY_TOKEN` is set, requests without the matching Bearer token receive
`401`. Leave `HTTP_HOST=127.0.0.1` when omitting `NOTIFY_TOKEN`.

| Response                  | Means                                                              |
| ------------------------- | ------------------------------------------------------------------ |
| `200 {"status":"sent"}`   | WhatsApp accepted the message.                                     |
| `202 {"status":"queued"}` | Not sent within 15 seconds. It stays queued; do not send it again. |
| `500 {"status":"error"}`  | The send failed for good.                                          |

## MCP

With `MCP_READ_TOKEN` or `MCP_SEND_TOKEN` set, the same server answers
[MCP](https://modelcontextprotocol.io) over streamable HTTP on `/mcp`. The
bearer token picks the tools:

| Token            | Tools                                                             |
| ---------------- | ----------------------------------------------------------------- |
| `MCP_READ_TOKEN` | `estado` and `revisar`, run as the owner. Photos come as caption. |
| `MCP_SEND_TOKEN` | `send_message` with `to` (phone number or chat id) and `text`.    |

```bash
claude mcp add --transport http library http://127.0.0.1:6000/mcp \
  --header "Authorization: Bearer <MCP_READ_TOKEN>"
```

`send_message` answers `sent`, or `queued` when the send is still to go out. No
token opens a command that moderates.

## Shutdown

[`lifecycle.ts`](../apps/library/src/bootstrap/lifecycle.ts) handles termination
once: `SIGINT` or `SIGTERM` exits `0`, and fatal session closes exit `1` so a
process supervisor can restart it. It stops intake, finishes running commands,
closes the HTTP server and SQLite, and disconnects Baileys within 15 seconds.
