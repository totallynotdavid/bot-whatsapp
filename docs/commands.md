# Commands

This page documents commands in `apps/community` (`@bot-whatsapp/community`).
For `apps/library`, see [Library bot](library-bot.md).

Messages starting with `COMMAND_PREFIX` (`/` by default) invoke a command.
Command names and aliases ignore case, replies are in Spanish, and unknown
commands suggest up to three similar enabled commands. `/help` lists enabled
commands allowed for your rank, and `/help <command>` prints usage details.

## Plain language

With `ROUTER_API_KEY` set, a direct message that does not start with the prefix
goes to a model, which picks at most one of `/help`, `/say`, `/sticker` and
`/tex`, or nothing. The pick runs as if the person had typed the command, with
the same rank checks. `/kick`, `/warn` and the other commands are never offered.

The model provider receives the text of each such message. A person gets at most
10 of them routed per 30 seconds.

## Ranks

| Rank    | Who                                                              |
| ------- | ---------------------------------------------------------------- |
| Regular | Everyone.                                                        |
| Premium | A user in `paid_users` whose `premium_expiry` is later than now. |
| Owner   | The number in `OWNER_PHONE`.                                     |

Each rank can run its own commands and those below it.

## Groups

Direct messages run every allowed command. Group chats require an active
registration (`/addgroup` then `/bot on`) for Regular commands except `/kick`,
`/warn`, `/features`, `/help`, and `/subscription`. Premium and Owner commands
always run in groups.

## Regular commands

| Command         | Aliases              | Usage                                          |
| --------------- | -------------------- | ---------------------------------------------- |
| `/help`         | `h`, `ayuda`         | `/help` or `/help <command>`                   |
| `/subscription` | `suscripcion`, `sub` | `/subscription`                                |
| `/features`     | `funciones`          | `/features` or `/features <on\|off> <feature>` |
| `/sticker`      | `s`, `stiker`        | `/sticker` with image/GIF/video, or as a reply |
| `/say`          | none                 | `/say [-voice] <text>`, or `/say` as a reply   |
| `/tex`          | none                 | `/tex <LaTeX>`                                 |
| `/warn`         | `advertir`           | `/warn` as a reply, or `/warn @user [reason]`  |
| `/kick`         | `ban`, `expulsar`    | `/kick` as a reply, or `/kick @user [reason]`  |

- `/features` lists per-chat switches (`sticker`, `say`, `tex`, `moderation`) as
  `feature_key: description`. Only the group owner or `OWNER_PHONE` can toggle
  them. Disabling a feature blocks its commands and removes them from `/help`.
- `/sticker` turns images (`jpeg`, `png`, `webp`, `gif`) or short videos (`mp4`,
  `webm`) up to 10 MB into a 512x512 WebP sticker via `BoundedQueue` and a
  progressive `ffmpeg` ladder (100 KB static, 500 KB and 6s animated caps).
- `/say` turns up to 1000 characters into a mono 48 kHz Ogg/Opus voice note via
  `TTS_API_URL`.
- `/tex` renders LaTeX inside `align*` to PNG using Typst and `mitex`.
- `/warn` and `/kick` require a WhatsApp group admin or `OWNER_PHONE`.
  Guardrails block self/bot removal, enforce a warn-first window, cap daily
  kicks per group, and log every decision in SQLite.

## Premium commands

| Command     | Usage            | Does                                                        |
| ----------- | ---------------- | ----------------------------------------------------------- |
| `/addgroup` | `/addgroup`      | Registers the current group under your number. Groups only. |
| `/bot`      | `/bot <on\|off>` | Turns the bot on or off in a group. Groups only.            |

## Owner commands

| Command       | Aliases                 | Usage                                              | Does                                          |
| ------------- | ----------------------- | -------------------------------------------------- | --------------------------------------------- |
| `/addpremium` | `darpremium`, `premium` | `/addpremium <days>` as a reply, or with a mention | Sets premium to end that many days from now.  |
| `/global`     | none                    | `/global <message>`                                | Sends a message to every active premium user. |
