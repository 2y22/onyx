# Onyx

A Bun workspace that holds the three lockstep packages of Onyx:

| Directory           | Package (provisional name) | Role                                                   |
| ------------------- | -------------------------- | ------------------------------------------------------ |
| `packages/core`     | `@onyx/core`               | **Core**. An Application depends on it at runtime.     |
| `packages/compiler` | `@onyx/compiler`           | The compiler. A development dependency only.           |
| `packages/cli`      | `@onyx/cli`                | The local CLI (`onyx`). A development dependency only. |

Each package declares its **Package Role** (`onyx.role`: `core` for Core, `tooling` for the compiler and the CLI). Production launch needs neither the compiler nor the CLI. Capability packages such as HTTP or Persistence belong to their own specifications and are not part of this workspace.

## Setup

Install the exact Bun version pinned in `packageManager` in `package.json`. It is currently 1.4.5:

```sh
curl -fsSL https://bun.com/install | bash -s "bun-v1.4.5"
```

Bun itself doesn't enforce the pin, so `bun run verify` checks it and fails on any other version.

## Verify (the definition of green)

```sh
bun run verify
```

This is the only command CI runs (`.github/workflows/ci.yml`, on every pull request and on pushes to `main`). In order, it:

1. deletes `node_modules` and runs a clean `bun install --frozen-lockfile`;
2. runs `bun run check:workspace`, the lockstep check (below);
3. runs `bun run check:boundaries`, the package boundaries check (below);
4. runs `bun run lint`, which is `biome ci --error-on-warnings` (lint and format);
5. runs `bun run typecheck`, which is `tsc --noEmit` on TypeScript 7;
6. runs `bun test`, including a production-only install of a fixture Application built from packed tarballs.

Run `bun run format` to apply Biome's fixes.

## Lockstep versions

Core, the compiler and the CLI always carry one exact version. `onyx.lockstep` in the root `package.json` lists their directories. `bun run check:workspace` (`scripts/lockstep.ts`) fails when:

- one package's version drifts from Core's;
- a dependency among the three is anything but the exact shared version (no `^`, `~`, ranges or `workspace:` specs);
- Core depends on the compiler or the CLI;
- the workspace contains a package that isn't one of the three;
- `bun.lock` still records an old version (a frozen install does not catch this);
- the running Bun differs from the pinned version.

To release a new version, bump all three together:

```sh
bun run release:bump <major|minor|patch|x.y.z> [notes.json]
```

The script rewrites the three versions and their internal dependencies, then refreshes `bun.lock`. Pass a JSON file keyed by package name to record breaking changes for this release, for example

```json
{ "@onyx/core": [{ "change": "Removed connect", "migration": "Call open instead" }] }
```

Each bump resets omitted packages to an empty list. Independently released packages supply the same list in `onyx.breakingChanges` in their own manifest. The Release workflow checks each change has migration guidance before uploading the release manifests.

## Release matrix

A package release must [preserve the public API](docs/compatibility.md#preserve-the-public-api), [preserve stable Core support](docs/compatibility.md#preserve-stable-core-support) and pass the release matrix, run by the Release workflow (`.github/workflows/release.yml`, started by hand) or locally:

```sh
bun run release:matrix coordinated <version>         # test the workspace at its lockstep version
bun run release:matrix package <dir>                   # release the Onyx Package whose source is at <dir>
bun run release:matrix core-candidate <version> [dir…]  # prepare a Core release candidate
```

For a coordinated release, the workflow checks and loads the workspace combination, runs the repository test suite and stages the [Ecosystem Snapshot](docs/evidence.md#ecosystem-snapshots) with the compiler only on success. A local run needs `--run <id>` and writes the compiler evidence and manifest in place.

For a package release, the matrix tests the package against its minimum Core, the latest stable Core of each supported major and the current Core candidates, each with the matching compiler and CLI, records every combination that ran in `packages/compiler/onyx-evidence.json`, and exits unsuccessfully when the release is blocked. The workflow ends in a dry run; publishing to a registry stays a human step. The rules are [ADR-0012](docs/adr/0012-release-matrix-tests-a-package-source-against-core-combinations.md).

## Start an Application

The starter ships with each coordinated CLI release. From an installed CLI, run `onyx new service` to create a new directory pinned to the release's tested [Ecosystem Snapshot](docs/evidence.md#ecosystem-snapshots). In that directory, use the Bun version in `packageManager`, run `bun install`, then `bunx onyx check` and `bun main.ts`.

If a newer tested release is available, the starter stops before writing and offers exact versions. Use `onyx new service --release 1.5.0` to select a specific release. Offline, the starter warns and can use only its own compiler's snapshot. To accept Core candidates, add `--prerelease @onyx/core`. Repeat the option for each additional package whose [Prerelease Consent](docs/compatibility.md#consent-to-prereleases) the starter should write into the Application.

## `onyx check`

An Application pins Core, the compiler and the CLI to one exact version in its `package.json` (Core under `dependencies`, the other two under `devDependencies`). Run the project-local CLI from the Application's directory:

```sh
bunx onyx check          # human-readable diagnostics on stderr
bunx onyx check --json   # a versioned machine-readable report on stdout
```

The first check validates the toolchain. It rejects a range or other inexact pin, pins that disagree, installed versions that differ from each other or from the pins, and a CLI from outside the project (such as a global install) at a version other than the pin. When it fails, no later check runs. `onyx check` reports and never re-pins, installs or substitutes a version. The diagnostic format, its codes and how to add a check are in [docs/diagnostics.md](docs/diagnostics.md).

Later checks walk the installed dependency tree. Every **Onyx Package** in it must declare a bounded **Core Range** that the one installed Core satisfies, and its required Onyx dependencies must be installed within their ranges. Contradictory transitive ranges are reported once as a conflict, with both dependency paths. No prerelease satisfies a range without the Application's **Prerelease Consent** (`"onyx": { "prereleases": ["@onyx/core"] }`). How to declare all of these is in [docs/compatibility.md](docs/compatibility.md).

Every relationship it validates, each Onyx Package against Core and against each Onyx Package it declares, gets a **Compatibility Verdict**: tested (naming the source of the results), untested (disclosing the gap in the evidence) or conflict. Only a conflict fails. After checking published Core Range history where available, the compiler judges tested combinations from **Compatibility Evidence** that is already installed: **Onyx Verification** in the compiler and **Author-reported Results** in each package. The format and the rules are in [docs/evidence.md](docs/evidence.md).

## `onyx upgrade`

Run `bunx onyx upgrade` in an installed Application to preview changes, or add `--json` for the diagnostic report and plans. An exact Ecosystem Snapshot ranks first, followed by combinations with Onyx Verification from the matrix, then those supported by declarations alone. Review the changes and migration guidance, then run `bunx onyx upgrade --apply <id>` with the ID from the preview. If the plan has changed, preview again.

The command tries registry releases of direct Onyx Packages and the lockstep toolchain in temporary installs beside the Application. It runs Bun with lifecycle scripts disabled and checks the resulting tree with the same checks as `onyx check`. Only a successful apply replaces the manifest, `bun.lock` and installed dependencies. Packages that need install scripts may need a separate build. Migrations remain manual.

## Package boundaries

`bun run check:boundaries` (`scripts/boundaries.ts`) fails when a workspace package declares no **Package Role** or crosses a boundary: Core depending on another Onyx package, an import of another package's internals, tooling on a production path, a capability depending on a transport, or a production package that doesn't install and load with only its declared dependencies. The rules for package authors, including what to do when a package needs something only internals offer, are in [docs/package-boundaries.md](docs/package-boundaries.md).

## Renaming the packages

The package names are provisional. To rename one, change its `name` and the dependency keys that refer to it in `packages/*/package.json`, then search the repo for the old name (tests, fixtures, imports) and run `bun install`. Directory paths, and so `onyx.lockstep`, don't change.
