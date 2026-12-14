# WhatsAppBot manual

This manual is for whoever runs the bot, and for whoever reads its code. The
pages go from first run to internals. To change the code, read
[Contributing](../../../.github/contributing.md).

1. [Getting started](getting-started.md): install the bot, run the offline REPL,
   or link WhatsApp.
2. [Configuration](configuration.md): environment variables and their defaults.
3. [Database](database.md): the SQLite tables and repositories.
4. [Commands](commands.md): every command with its aliases, usage, and rank.
5. [Deployment](deployment.md): run the bot, keep its session, and log in again.
6. [How it works](how-it-works.md): message flow, jobs, disconnects, and
   shutdown.
7. [Architecture](architecture.md): layers, ports, the WhatsApp transport, and
   lint-enforced rules.
