# Database

The bot keeps all state in one SQLite file (`DB_PATH`, WAL journal mode, foreign
keys enabled) opened via `@bot-whatsapp/whatsapp/sqlite`. Tables are created
automatically on startup.

## App tables (`apps/whatsapp-bot`)

- `paid_users` (`phone_number`, `premium_expiry`, `customer_name`): Premium
  subscriptions (`src/infrastructure/database/repositories/user-repository.ts`).
- `premium_groups` (`group_id`, `group_name`, `contact_number`, `is_active`):
  Registered groups
  (`src/infrastructure/database/repositories/group-repository.ts`).

## Toolkit tables (`@bot-whatsapp/whatsapp` & `@bot-whatsapp/whatsapp-baileys`)

- `feature_switches` (`chat_id`, `feature_key`, `enabled`, `updated_at`):
  Per-chat feature toggle overrides.
- `moderation_settings`, `moderation_warnings`, `moderation_log`: Per-group
  moderation policy, warning window history, and full removal audit log.
- `baileys_messages` (`id`, `payload`, `seq`): Persistent cache of up to 2000
  recent WhatsApp messages (preserving binary media keys) so replies, reactions,
  and media downloads keep working across restarts.
