# Onyx

Bun workspace holding the three lockstep packages of Onyx:

| Directory           | Package (provisional name) | Role                                                   |
| ------------------- | -------------------------- | ------------------------------------------------------ |
| `packages/core`     | `@onyx/core`               | **Core**. An Application depends on it at runtime.     |
| `packages/compiler` | `@onyx/compiler`           | The compiler. A development dependency only.           |
| `packages/cli`      | `@onyx/cli`                | The local CLI (`onyx`). A development dependency only. |

## Setup

Install the exact Bun version pinned in `packageManager` in `package.json`:

```sh
curl -fsSL https://bun.com/install | bash -s "bun-v1.4.5"
```

`bun run verify` enforces this pin and fails on any other Bun version.

## Verify

```sh
bun run verify
```

This is the definition of green and the only command CI runs. Run `bun run format` to apply Biome's fixes.

## Lockstep versions

Core, the compiler and the CLI always move together at one exact version. Change their versions only with:

```sh
bun run release:bump <major|minor|patch|x.y.z> [notes.json]
```

Pass an optional JSON file keyed by package name to record `onyx.breakingChanges` (`[{ "change", "migration" }]`) for the release.

## Documentation

- [docs/package-boundaries.md](docs/package-boundaries.md) — package roles and boundary rules for package authors.
- [docs/compatibility.md](docs/compatibility.md) — Core Ranges, Prerelease Consent, conformance suite and API stability limits.
- [docs/evidence.md](docs/evidence.md) — versioned Compatibility Evidence format and Ecosystem Snapshots.
- [docs/diagnostics.md](docs/diagnostics.md) — framework diagnostic codes.
- [docs/adr/](docs/adr/) — architecture decision records.
