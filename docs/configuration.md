# Configuration

The bots and the gateway validate environment variables at startup with `zod`,
under `src/config/`. Bun loads `.env` from the app directory. Omit optional
variables instead of setting empty values. The bots require only `OWNER_PHONE`.

## Community bot (`apps/community`)

See [`apps/community/.env.example`](../apps/community/.env.example).

| Variable              | Default                   | Description                                                         |
| --------------------- | ------------------------- | ------------------------------------------------------------------- |
| `OWNER_PHONE`         | required                  | Owner WhatsApp number, 10 to 15 digits (for example `51999999999`). |
| `COMMAND_PREFIX`      | `/`                       | Command prefix, 1 to 3 characters.                                  |
| `DB_PATH`             | `./data/community.sqlite` | SQLite database file path (or `:memory:`).                          |
| `BAILEYS_AUTH_DIR`    | `.baileys_auth`           | Directory holding Baileys session credentials.                      |
| `MAX_CONCURRENT_JOBS` | `4`                       | Maximum concurrent sticker conversions (`1` to `32`).               |
| `TTS_API_URL`         | none                      | OpenAI-compatible `/audio/speech` URL. Enables `/say`.              |
| `TTS_API_KEY`         | none                      | Optional Bearer token sent to `TTS_API_URL`.                        |
| `TTS_MODEL`           | `gpt-4o-mini-tts`         | Model passed in TTS requests.                                       |
| `TTS_VOICE`           | `alloy`                   | Default voice used by `/say`.                                       |
| `ROUTER_API_KEY`      | none                      | Anthropic API key. Turns on [plain language](commands.md).          |
| `ROUTER_API_URL`      | Anthropic                 | Base URL of a Messages API.                                         |
| `ROUTER_MODEL`        | `claude-haiku-5-5`        | Model that picks the command for a plain message.                   |
| `NODE_ENV`            | `production`              | `development`, `production`, or `test`.                             |
| `LOG_LEVEL`           | `info`                    | `debug`, `info`, `warn`, or `error`.                                |

Without `TTS_API_URL`, `/say` replies
`"El comando /say no está disponible en este momento."`.

## Library bot (`apps/library`)

See [`apps/library/.env.example`](../apps/library/.env.example).

| Variable           | Default                 | Description                                                     |
| ------------------ | ----------------------- | --------------------------------------------------------------- |
| `OWNER_PHONE`      | required                | Owner WhatsApp number, 10 to 15 digits.                         |
| `COMMAND_PREFIX`   | `!`                     | Command prefix, 1 to 3 characters.                              |
| `DB_PATH`          | `./data/library.sqlite` | SQLite database file path (`library_attendance`, `librarians`). |
| `PHOTOS_DIR`       | `./data/library-photos` | Local directory storing attendance photos per librarian.        |
| `BAILEYS_AUTH_DIR` | `.baileys_auth`         | Directory holding Baileys session credentials.                  |
| `HTTP_HOST`        | `127.0.0.1`             | Listen host for `POST /send-message` and `/mcp`.                |
| `HTTP_PORT`        | `6000`                  | Listen port for `POST /send-message` and `/mcp`.                |
| `NOTIFY_TOKEN`     | none                    | Optional Bearer token required for `POST /send-message`.        |
| `MCP_READ_TOKEN`   | none                    | Bearer token for the [MCP](library-bot.md#mcp) read tools.      |
| `MCP_SEND_TOKEN`   | none                    | Bearer token for `send_message`. Must differ from the read one. |
| `NODE_ENV`         | `production`            | `development`, `production`, or `test`.                         |
| `LOG_LEVEL`        | `info`                  | `debug`, `info`, `warn`, or `error`.                            |

## Gateway (`apps/gateway`)

See [`apps/gateway/.env.example`](../apps/gateway/.env.example).

| Variable               | Default     | Description                                              |
| ---------------------- | ----------- | -------------------------------------------------------- |
| `GATEWAY_API_TOKEN`    | required    | Bearer token a client sends. At least 32 characters.     |
| `GATEWAY_EVENT_SECRET` | required    | Signs the events. At least 32 characters.                |
| `GATEWAY_EVENTS_URL`   | required    | The client's webhook. Also the host of the login copies. |
| `GATEWAY_ID`           | required    | This gateway's id, as the client registered it.          |
| `AUTH_KEY`             | required    | Base64 of 32 bytes. Encrypts the login copies.           |
| `DATA_DIR`             | `./data`    | One folder per session: keys, events and sent keys.      |
| `HTTP_HOST`            | `127.0.0.1` | Listen host.                                             |
| `HTTP_PORT`            | `6100`      | Listen port.                                             |
| `LOG_LEVEL`            | `info`      | `debug`, `info`, `warn`, or `error`.                     |
