# Core ranges and Onyx dependencies

How an **Onyx Package** declares the **Core** versions and the other Onyx Packages it works with, and how an **Application** consents to prereleases. `onyx check` enforces all of it on the Application's installed tree. The rules come from [Onyx — Package boundaries and version compatibility](https://github.com/2y22/onyx/issues/185) § Defaults and lifecycle, and the decision behind them is [ADR-0009](adr/0009-core-range-is-a-bounded-peer-dependency.md).

## Declare a Core Range

Any installed package that names `@onyx/core` in `dependencies`, `optionalDependencies` or `peerDependencies` is an Onyx Package, first-party or third-party, direct or transitive. It declares its **Core Range** as a bounded peer dependency:

```json
{
  "name": "@acme/persistence",
  "peerDependencies": { "@onyx/core": ">=1.4.0 <2.0.0" }
}
```

- **Bounded** means valid semver with an upper bound in every alternative. `>=1.4.0 <2.0.0`, `^1.4.0` and `1.x` pass. `>=1.4.0`, `*`, `latest`, `workspace:*` and `>=1.4.0 <2.0.0 || >=3.0.0` fail (`ONYX2010`).
- **A peer, not a dependency.** A package that names Core only in `dependencies` fails (`ONYX2009`). A peer resolves to the Application's one Core; a dependency can install a second one.
- Core, the compiler and the CLI declare no Core Range: they share one exact version, which the toolchain check enforces.

`onyx check` then requires the one installed Core to satisfy every Core Range (`ONYX2011`). When two ranges don't overlap at all, so that no Core could satisfy both, it reports them once as a conflict with both dependency paths, the installed Core and both ranges (`ONYX2012`). It never checks two unrelated Extensions against each other.

## Preserve stable Core support

From 1.0.0 onward, a stable minor or patch of an Onyx Package must keep every stable Core version covered by its previous stable release in the same package major. The predecessor is the highest lower version by semver. Dropping a Core major, raising a minimum, lowering a maximum or leaving a gap requires a new package major. Widening is allowed. Core prereleases are outside this promise because they require Prerelease Consent.

The release workflow runs `bun run release:narrowing <dir>` independently of the matrix. Both use the registry configured for Bun. The compiler's public `checkCoreRangeNarrowing({ name, version, coreRange }, releases)` takes a bounded Core Range and a `ReleaseSource`. It returns the predecessor's version and range when support was dropped. A missing predecessor or one without a bounded Core Range gives no baseline.

`onyx check` reports a confirmed narrowing as a conflict (`ONYX2017`), even when the installed Core satisfies the new range. If registry history is unavailable, the release gate fails and the Application keeps its offline verdicts. The synchronous compiler checks use installed files alone.

## Declare Onyx dependencies

An Onyx Package that needs another one declares it with npm's fields, each with its own range:

| Field                                                      | Meaning                                      |
| ---------------------------------------------------------- | -------------------------------------------- |
| `peerDependencies` (recommended) or `dependencies`         | Required: it must be installed (`ONYX2013`). |
| `peerDependenciesMeta: { "<name>": { "optional": true } }` | Optional peer: it may be absent.             |
| `optionalDependencies`                                     | Optional: it may be absent.                  |

A dependency that is present, required or optional, must satisfy its range when it is itself an Onyx Package (`ONYX2014`). A spec that isn't a semver range, such as an alias, a file or a git spec, has no range to judge. When a name appears in several fields, the first of `dependencies`, `optionalDependencies` and `peerDependencies` decides ([ADR-0008](adr/0008-one-installed-tree-walker-identified-by-real-path.md)).

Bun validates no peer ranges and auto-installs a missing required peer, so `onyx check` is what enforces these rules.

## Consent to prereleases

By default no prerelease satisfies any range, not even `>=2.1.0-rc.0 <3.0.0`. An Application that wants to run a prerelease lists the packages whose prereleases it accepts, under the `onyx` key of its own `package.json`:

```json
{
  "onyx": { "prereleases": ["@onyx/core"] }
}
```

With **Prerelease Consent**, a prerelease of a listed package satisfies every range it lies inside. Because Core, the compiler and the CLI release in lockstep, consent to any one of them (typically `@onyx/core`) covers the matching lockstep releases of all three; otherwise, consent to one package isn't consent to another. Only the Application can give it: no dependency can consent on its behalf, so Onyx testing a release candidate never opts an Application in. Any value other than a list of package names fails (`ONYX2015`) and consents to nothing.

Checks and commands that judge versions (upgrade choices, the release matrix, `onyx upgrade`) use the same rule, through `satisfies` in `packages/compiler/src/onyx-packages.ts`. The release matrix, which has no Application, consents to Core prereleases for its own testing only, through `satisfiesWithConsent`.

## What `onyx check` never does

Only conflicts fail. `onyx check` reports, and never downgrades a package, overrides a requirement, disables an Extension or adds another Core to resolve a conflict.

Only a conflict fails, and evidence never changes that. Every other relationship is reported as tested or untested, from the Compatibility Evidence in [docs/evidence.md](evidence.md).

## Run conformance before publishing

Declare a bounded Core peer range, a package name and version, and a `test` script that runs your package's tests. Install `@onyx/cli` as a development dependency. From the package directory, run the same command locally or in CI with a run identifier such as your CI run URL.

```sh
bunx onyx conformance
bunx onyx conformance --candidates --run "$CI_RUN_URL" --json
```

The suite uses Bun's configured registry to check the previous stable release and install each combination in a temporary copy of your source. It checks required and optional dependencies before running your tests. The minimum published stable Core and the latest stable Core in each supported major must pass with the matching compiler and CLI. Gate publication on exit code 0. `--candidates` adds current Core candidates for testing only. Their failures do not block publication or change consumer consent.

Include the generated `onyx-evidence.json` at the root of your published package, including it in `files` if you use an allowlist. Each run appends [Author-reported Results](evidence.md) for combinations that ran, including failures. Without `--run` the suite generates a run ID. An Application with an exact passing combination sees the author attribution in `onyx check`. Only the compiler can supply Onyx Verification.

## Preserve the public API

Run `bun run release:api package <dir>` from the workspace root. For a lockstep release use the same trigger and target as the release matrix (`coordinated <version>` or `core-candidate <version>`). The gate reads the versions in the manifests being packed. The Release workflow publishes the staged manifests as the `onyx-api` artifact and restores them before packing. For manual publication, overlay that artifact on the same checkout after restoring any coordinated compiler evidence. Publishing the original manifests would lose the baseline for the next release.

Each staged manifest carries its entry points, emitted TypeScript declarations and deprecations in `onyx.api`. This keeps the history available through the configured registry after workflow artifacts expire. The first stable release establishes a baseline. Later stable releases compare with the highest lower stable version of that package. A missing baseline on that version blocks release. Prereleases record their surface but neither establish a baseline nor authorize removal.

Within a major, retain every public entry point and export. A replacement value must be assignable to its old type. Exported types must work in both directions because consumers can supply and receive them. Additions and new deprecations are welcome. Mark the declaration with `/** @deprecated Use the replacement instead. */` in a stable release before removing it in the next major. Any stable release of the preceding major can supply the deprecation, even if the last one omitted the tag. To retire a subpath, deprecate all its exports first.

**Review limits.** The gate checks explicit TypeScript entry points and tracks JSON entry points by name. It rejects wildcard and conditional exports. It checks exported symbols and their immediate members, with TypeScript assignability for signatures. Review overload resolution, nested members, generic constraints, types from external dependencies and uses of `any` separately. TypeScript can accept changes that alter inference or reject equivalent nominal types. Review runtime behavior, defaults, validation, JSON contents, CLI behavior and migration guidance on every release. Configuration Contracts and Extension Points come under the same checks when exposed as public exports. Their semantics still need review.
