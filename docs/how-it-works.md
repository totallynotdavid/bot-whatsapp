# How it works

This page follows a message through the bot, then covers in-process jobs, rate
limiting, disconnects, and shutdown. [Architecture](architecture.md) maps the
code.

## From message to reply

1. The transport hands each message to the [core](architecture.md#core) bot. The
   bot reads it as a command when it starts with `COMMAND_PREFIX`, and runs it
   once. For a known command it reacts with ⏳. A direct message without the
   prefix can reach a command through [plain language](commands.md).
2. The community [hooks](../apps/community/src/application/hooks.ts) enforce the
   per-user sliding-window `RateLimiter` (owners are exempt), then check user
   rank, group registration and activity when `requiresActiveGroup` applies, and
   `FeatureRegistry.isCommandEnabled(chatId, command)`. An unknown command gets
   the closest enabled names as a suggestion.
3. The command returns `text`, `media`, `queued`, `error`, or `none`.
   [`to-result.ts`](../apps/community/src/presentation/to-result.ts) turns that
   into replies that quote the command.
4. The outbox sends the replies. The bot then removes ⏳, or replaces it with ❌
   when the command failed or a reply was not sent.
5. Unexpected exceptions and unsent replies are logged and reported to
   `OWNER_PHONE` via `OwnerNotifier` using `redactPhone` (never leaking user
   message bodies or full phone numbers).

## Jobs

Slow media conversions (`/sticker`) run on an in-process `BoundedQueue`
(`@bot-whatsapp/whatsapp/runtime`) with bounded concurrency
(`MAX_CONCURRENT_JOBS`). A failed download or conversion runs once more, then
the user gets one error notice. The outbox retries the send itself.

## Disconnects and shutdown

- Baileys automatically reconnects after transient drops with exponential
  backoff (1s up to 30s).
- Fatal closes (`loggedOut`, `connectionReplaced`) invoke `onClose` and trigger
  clean shutdown with exit code `1`. `SIGINT`/`SIGTERM` shut down with exit code
  `0`.
- Shutdown steps run once in order: stop message intake, drain `BoundedQueue`,
  drain the bot, close SQLite, and disconnect the transport (with a 15-second
  hard exit deadline). Sends that must wait stay queued for the next start.
