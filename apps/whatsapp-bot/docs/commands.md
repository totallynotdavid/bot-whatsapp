# Commands

A message that starts with the command prefix (`/` by default, see
[configuration](configuration.md)) runs a command. Names and aliases ignore
case. Replies are in Spanish. An unknown command suggests up to three similar
enabled commands.

`/help` lists the enabled commands your rank can run. `/help tex` shows one
command's usage and minimum rank.

## Ranks

| Rank    | Who                                                              |
| ------- | ---------------------------------------------------------------- |
| Regular | Everyone.                                                        |
| Premium | A user in `paid_users` whose `premium_expiry` is later than now. |
| Owner   | The number in `OWNER_PHONE`.                                     |

Each rank can run its own commands and those below it.

## Groups

In a private chat every command your rank allows runs. In a group, a Regular
command runs only if the group is registered and active (`/addgroup` then
`/bot on`). `/kick`, `/warn`, and `/subscription` skip that check. Premium and
Owner commands never need it.

## Regular commands

| Command         | Aliases              | Usage                                          |
| --------------- | -------------------- | ---------------------------------------------- |
| `/help`         | `h`, `ayuda`         | `/help` or `/help <command>`                   |
| `/subscription` | `suscripcion`, `sub` | `/subscription`                                |
| `/features`     | `funciones`          | `/features` or `/features <on\|off> <feature>` |
| `/sticker`      | `s`, `stiker`        | `/sticker` with image/GIF/video, or as a reply |
| `/say`          |                      | `/say [-voice] <text>`, or `/say` as a reply   |
| `/tex`          |                      | `/tex <LaTeX>`                                 |
| `/warn`         | `advertir`           | `/warn` as a reply, or `/warn @user [reason]`  |
| `/kick`         | `ban`, `expulsar`    | `/kick` as a reply, or `/kick @user [reason]`  |

- `/features` lists per-chat feature switches (`sticker`, `say`, `tex`,
  `moderation`). Only the user who registered the group or the bot owner can
  toggle features. Disabling a feature blocks its commands and hides them from
  `/help`.
- `/sticker` turns an image (`jpeg`, `png`, `webp`, `gif`) or video (`mp4`,
  `webm`) up to 10 MB into a 512x512 WebP sticker via an in-process bounded job
  queue and progressive `ffmpeg` size ladder.
- `/say` sends text (up to 1000 characters) as a mono 48 kHz Ogg/Opus voice note
  using the configured OpenAI-compatible TTS endpoint (`TTS_API_URL`).
- `/tex` renders LaTeX math inside `align*` as a PNG using Typst + Mitex.
- `/warn` and `/kick` require a WhatsApp group admin or the bot owner.
  Guardrails refuse removing the bot or caller, enforce warn-first before
  removal, cap daily kicks per group, and audit every decision in SQLite.

## Premium commands

| Command     | Usage            | Does                                                        |
| ----------- | ---------------- | ----------------------------------------------------------- |
| `/addgroup` | `/addgroup`      | Registers the current group under your number. Groups only. |
| `/bot`      | `/bot <on\|off>` | Turns the bot on or off in a group. Groups only.            |

## Owner commands

| Command       | Aliases                 | Usage                                              | Does                                          |
| ------------- | ----------------------- | -------------------------------------------------- | --------------------------------------------- |
| `/addpremium` | `darpremium`, `premium` | `/addpremium <days>` as a reply, or with a mention | Sets premium to end that many days from now.  |
| `/global`     |                         | `/global <message>`                                | Sends a message to every active premium user. |
