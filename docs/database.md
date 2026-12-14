# Database

Both apps store all state in a single SQLite file (`DB_PATH`, WAL journal mode,
foreign keys enabled) opened through `@bot-whatsapp/whatsapp/sqlite`. Tables are
created automatically on first run.

## Community bot tables (`apps/community`)

- `paid_users` (`phone_number`, `premium_expiry`, `customer_name`): Premium
  subscriptions
  ([`user-repository.ts`](../apps/community/src/infrastructure/database/repositories/user-repository.ts)).
- `premium_groups` (`group_id`, `group_name`, `contact_number`, `is_active`):
  Registered groups
  ([`group-repository.ts`](../apps/community/src/infrastructure/database/repositories/group-repository.ts)).

## Library bot tables (`apps/library`)

- `library_attendance` (`id`, `action`, `manager_number`, `image_url`,
  `created_at`): Attendance events
  ([`sqlite-attendance-store.ts`](../apps/library/src/infrastructure/sqlite/sqlite-attendance-store.ts)).
- `librarians` (`phone_number`, `name`): Authorized librarian directory.
- `command_logs` & `error_logs`: Command usage metrics and phone/error-redacted
  failure audit rows
  ([`sqlite-event-log.ts`](../apps/library/src/infrastructure/sqlite/sqlite-event-log.ts)).

## Core tables (`@bot-whatsapp/core`, used by `apps/library`)

- `core_inbox` (`channel`, `chat_id`, `id`, `at`): Messages already run, kept
  seven days ([`inbox.ts`](../packages/core/src/inbox.ts)).
- `core_seen` (`channel`, `chat_id`, `at`): When each chat last wrote, for the
  reply window.
- `core_outbox`: Queued and finished sends with their attempts and failure
  reason. Finished rows are kept seven days
  ([`outbox.ts`](../packages/core/src/outbox.ts)).

## Toolkit tables (`@bot-whatsapp/whatsapp` and `@bot-whatsapp/whatsapp-baileys`)

- `feature_switches` (`chat_id`, `feature_key`, `enabled`, `updated_at`):
  Per-chat feature toggle overrides (`packages/whatsapp/src/features.ts`).
- `moderation_settings`, `moderation_warnings`, `moderation_log`: Per-group
  moderation window/cap policy, warning history, and removal audit trail
  (`packages/whatsapp/src/moderation.ts`).
- `baileys_messages` (`id`, `payload`, `seq`): Persistent cache of up to 2000
  recent WhatsApp messages (preserving binary `Uint8Array` media keys) so
  replies, reactions, and media downloads survive restarts
  (`packages/whatsapp-baileys/src/message-store.ts`).
