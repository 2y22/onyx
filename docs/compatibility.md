# Compatibility and conformance

Author guide for declaring a **Core Range**, consenting to prereleases, running the conformance suite, and preserving API and Core compatibility ([ADR-0009](adr/0009-core-range-is-a-bounded-peer-dependency.md)).

## Declare a Core Range

Every **Onyx Package** (other than Core, the compiler and the CLI) declares its **Core Range** as a bounded semver peer dependency on `@onyx/core`:

```json
{
  "name": "@acme/persistence",
  "peerDependencies": { "@onyx/core": ">=1.4.0 <2.0.0" }
}
```

- **Bounded** means valid semver with an upper bound in every alternative (`>=1.4.0 <2.0.0`, `^1.4.0`, `1.x`). Unbounded ranges (`>=1.4.0`, `*`, `latest`, `workspace:*`) fail (`ONYX2010`).
- Declare Core in `peerDependencies`, never only in `dependencies` (`ONYX2009`).
- Declare dependencies on other Onyx Packages in `peerDependencies` (recommended) or `dependencies` when required, and `optionalDependencies` or `peerDependenciesMeta.<name>.optional: true` when optional.

## Preserve stable Core support

From `1.0.0` onward, a stable minor or patch release of an Onyx Package must keep every stable Core version covered by its previous stable release in the same major (`ONYX2017`). Raising a minimum, lowering a maximum or introducing a gap requires a new package major; widening is allowed.

## Consent to prereleases

By default no prerelease satisfies any range, not even `>=2.1.0-rc.0 <3.0.0`. An **Application** consents by listing package names under `onyx.prereleases` in its own `package.json`:

```json
{
  "onyx": { "prereleases": ["@onyx/core"] }
}
```

Because Core, the compiler and the CLI release in lockstep, consent to any one of them (typically `@onyx/core`) covers the matching lockstep releases of all three; otherwise, consent to one package isn't consent to another. Only the Application can give consent: no dependency can consent on its behalf, so candidate testing never opts consumers in. Any value other than a list of package names fails (`ONYX2015`) and consents to nothing.

## Run conformance before publishing

Declare a bounded Core peer range, a package name and version, and a `test` script. Install `@onyx/cli` as a development dependency and run from the package directory:

```sh
bunx onyx conformance
bunx onyx conformance --candidates --run "$CI_RUN_URL" --json
```

The suite checks declarations, enforces stable Core range preservation against the previous stable release, and runs your `test` script against the minimum published stable Core and the latest stable Core of each supported major (with matching compiler and CLI). Gate publication on exit code `0`. `--candidates` adds current Core candidates without blocking publication or changing consumer consent.

Ship the generated `onyx-evidence.json` at the root of your published package (include it in `files` if you use an allowlist). It carries [Author-reported Results](evidence.md); only the compiler supplies Onyx Verification.

## Preserve the public API

Within a stable major (`>=1.0.0`), retain every public entry point and export with compatible types and signatures. Additions and new deprecations are allowed in any minor. Mark a declaration with `/** @deprecated ... */` in a stable release of the previous major before removing it in the next major.

**What the API gate can't detect.** The gate checks explicit TypeScript entry points and tracks JSON entry points by name (rejecting wildcard and conditional exports). It checks exported symbols and their immediate members using TypeScript assignability. It cannot detect changes to overload resolution, nested member types, generic constraints, types imported from external dependencies, uses of `any`, type-inference regressions, nominal-type incompatibilities, runtime behavior, defaults, validation rules, JSON file contents, CLI behavior, or migration guidance quality. Review those on every release. Configuration Contracts and Extension Points fall under the same type checks once exposed as public exports, while their runtime semantics remain a review responsibility.
