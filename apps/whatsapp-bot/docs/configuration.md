# Configuration

The bot reads its settings from environment variables. Bun loads
`apps/whatsapp-bot/.env` on its own; `.env.example` lists every variable. The
schema is `src/config/schema.ts`. If a variable is invalid, the bot prints every
problem and exits.

Only `OWNER_PHONE` is required. To use a default, leave the line out: a variable
that is present but empty fails validation instead of falling back.

| Variable              | Default                      | Description                                                                        |
| --------------------- | ---------------------------- | ---------------------------------------------------------------------------------- |
| `OWNER_PHONE`         | required                     | Your WhatsApp number, 10 to 15 digits (for example `51999999999`). Has Owner rank. |
| `COMMAND_PREFIX`      | `/`                          | Text that starts a command, 1 to 3 characters.                                     |
| `DB_PATH`             | `./data/whatsapp-bot.sqlite` | Path to the SQLite database file (or `:memory:`).                                  |
| `BAILEYS_AUTH_DIR`    | `.baileys_auth`              | Directory storing Baileys WhatsApp session credentials.                            |
| `MAX_CONCURRENT_JOBS` | `4`                          | Concurrency limit for in-process background jobs (`1` to `32`).                    |
| `TTS_API_URL`         | none                         | OpenAI-compatible `/audio/speech` endpoint URL. Enables `/say`.                    |
| `TTS_API_KEY`         | none                         | Optional Bearer token sent to `TTS_API_URL`.                                       |
| `TTS_MODEL`           | `gpt-4o-mini-tts`            | Model sent in the TTS request body.                                                |
| `TTS_VOICE`           | `alloy`                      | Default voice used by `/say` when no `-voice` flag is given.                       |
| `NODE_ENV`            | `production`                 | `development`, `production`, or `test`.                                            |
| `LOG_LEVEL`           | `info`                       | `debug`, `info`, `warn`, or `error`.                                               |

Without `TTS_API_URL`, `/say` replies "El comando /say no está disponible en
este momento." and does nothing else.

[Getting started](getting-started.md) shows the first run.
