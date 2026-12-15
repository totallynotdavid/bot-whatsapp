# Contributing

This covers how to set up the workspace, check a change, and add a command.
[Architecture](../docs/architecture.md) is the code map.

## Set up

```bash
git clone https://github.com/risinghq/whatsapp
cd whatsapp
mise install
bun install --frozen-lockfile
```

`mise install` installs Bun, Node, and `ffmpeg` at the versions in `mise.toml`.
Media tests invoke `ffmpeg` and `ffprobe` directly.

## Check a change

Run these from the repository root:

| Command                         | Does                                                  |
| ------------------------------- | ----------------------------------------------------- |
| `bun install --frozen-lockfile` | Installs dependencies from `bun.lock`.                |
| `bun run fix`                   | Applies safe `oxlint` fixes and formats with `oxfmt`. |
| `bun run lint`                  | Checks `oxlint` (warnings as errors) and `oxfmt`.     |
| `bun run typecheck`             | Runs `tsc --noEmit` across every app and package.     |
| `bun run test`                  | Runs the Vitest test suite via Bun.                   |
| `bun run check`                 | Runs `lint`, `typecheck`, and `test` without writes.  |

Use `bun run test`. Running `bun test` directly fails on Vitest files.

CI runs on pull requests and pushes to `master` on Linux
([`ci.yml`](workflows/ci.yml)). It installs tools from `mise.toml`, runs
`bun install --frozen-lockfile`, and runs `bun run check`.

## Tests

Tests live in each package and app under `tests/`. They run real SQLite
repositories in memory (`openDatabase(":memory:")`) and use `FakeTransport`
instead of connecting to WhatsApp.

The transports run a shared contract test suite
(`packages/whatsapp/src/transport/testing.ts`) against `FakeTransport`,
`BaileysTransport` (with a mocked socket) and `CloudTransport` (with a Graph API
in memory).

## Add a command

1. Create a command class in `apps/community/src/application/commands/`:

   ```typescript
   import { BaseCommand } from "./base-command";
   import type {
     CommandMetadata,
     CommandContext,
     CommandResult,
   } from "../../domain/command";
   import { Rank } from "../../domain/user";

   export class MyCommand extends BaseCommand {
     readonly metadata: CommandMetadata = {
       name: "mycommand",
       aliases: [],
       minRank: Rank.REGULAR,
       description: "Saluda al usuario",
       usage: "mycommand",
     };

     async execute(context: CommandContext): Promise<CommandResult> {
       return { type: "text", content: `Hola, ${context.user.name}` };
     }
   }
   ```

2. Register it in `createCommands`
   (`apps/community/src/application/commands/index.ts`). If it belongs to a
   feature toggle, register its key and command name in
   `apps/community/src/application/features.ts`.
3. Write tests in `apps/community/tests/` and run `bun run check`.

Commands declare only the dependencies they need using `Pick<CommandDeps, ...>`.
User-facing Spanish strings live in `apps/community/src/i18n/es.ts`.

## Debug

Logs are JSON lines written to stdout. From `apps/community` or `apps/library`:

```bash
LOG_LEVEL=debug bun start
```
