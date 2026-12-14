# Agent rules

The package map and layer rules live in
[docs/architecture.md](docs/architecture.md). The check and test tasks live in
[.github/contributing.md](.github/contributing.md).

- Keep code comments minimal: record invariants, external API quirks, or
  non-obvious decisions. Put system explanations in the
  [manual](docs/readme.md).
- `bun run lint` enforces the layer boundaries between `domain`, `application`,
  `infrastructure`, and transport adapters.
- Run tests with `bun run test` (never bare `bun test`, which skips Vitest
  setup).
- Run `bun run check` before reporting a change done.
