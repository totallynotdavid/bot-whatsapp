# How it works

This page follows a message through the bot, then covers in-process jobs, rate
limiting, disconnects, and shutdown. [Architecture](architecture.md) maps the
code.

## From message to reply

1. Baileys delivers each message whose body starts with `COMMAND_PREFIX` to
   `MessageProcessor.process`. Other messages are skipped without conversion.
2. `MessageProcessor` enforces the per-user sliding-window `RateLimiter` (owners
   are exempt), reacts with ⏳, and calls `CommandExecutor.execute`.
3. `CommandExecutor` parses the command, checks user rank, checks group
   registration/activity when `requiresActiveGroup` applies, and checks
   `FeatureRegistry.isCommandEnabled(chatId, command)`.
4. The command returns `text`, `media`, `sticker`, `queued`, `error`, or `none`.
5. `ResponseBuilder` sends the reply and clears ⏳.
6. Unexpected exceptions are logged with `redactError` and reported to
   `OWNER_PHONE` via `OwnerNotifier` using `redactPhone` (never leaking user
   message bodies or full phone numbers).

## Jobs

Slow media conversions (`/sticker`) run on an in-process `BoundedQueue`
(`@bot-whatsapp/whatsapp/runtime`) with bounded concurrency
(`MAX_CONCURRENT_JOBS`) and automatic retry. After retries exhaust, the user
gets one error notice.

## Disconnects and shutdown

- Baileys automatically reconnects after transient drops with exponential
  backoff (1s up to 30s).
- Fatal closes (`loggedOut`, `connectionReplaced`) invoke `onClose` and trigger
  clean shutdown with exit code `1`. `SIGINT`/`SIGTERM` shut down with exit code
  `0`.
- Shutdown steps run once in order: stop message intake, drain `BoundedQueue`,
  close SQLite, and disconnect the transport (with a 15-second hard exit
  deadline).
