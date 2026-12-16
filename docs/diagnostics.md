# Framework diagnostics

Every Onyx command reports problems as framework diagnostics. The model lives in **Core** (`packages/core/src/diagnostics.ts`) and has no dependencies, so diagnostics never need an observability package. The format follows [Onyx — Development, build integrity and inspection](https://github.com/2y22/onyx/issues/192) § Failures and diagnostics. The decision behind it is [ADR-0006](adr/0006-versioned-diagnostic-report-with-stable-codes.md).

## Fields

| Field             | Required       | Meaning                                                                                                                                                                                                                                                                        |
| ----------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `code`            | yes            | Stable code, `ONYX` and four digits (see [Codes](#codes)).                                                                                                                                                                                                                     |
| `severity`        | yes            | `error` fails the command; `warning` doesn't.                                                                                                                                                                                                                                  |
| `title`           | yes            | One line that names the problem.                                                                                                                                                                                                                                               |
| `location`        | where authored | `{ file, line, column }`. `file` is relative to the project root; line and column are 1-based.                                                                                                                                                                                 |
| `declaration`     | where authored | The responsible declaration exactly as written, such as `"@onyx/core": "^1.2.0"`.                                                                                                                                                                                              |
| `path`            | where relevant | The affected dependency path, from the Application to the package at fault.                                                                                                                                                                                                    |
| `versions`        | where relevant | `[{ package, installed?, required? }]`. A missing `installed` means not installed.                                                                                                                                                                                             |
| `dependencyPaths` | where several  | `[{ path, installed?, required?, directory? }]`: every path involved when a problem spans more than one, such as each copy of a duplicate Core. `required` is what the path's last step declares; `directory` is where the package is installed, relative to the project root. |
| `cause`           | yes            | Why it is a problem.                                                                                                                                                                                                                                                           |
| `fix`             | yes            | A concrete change that resolves it. A fix is advice: no command applies it without being asked.                                                                                                                                                                                |

## Output

- **Human** (default): `renderDiagnostics` writes each diagnostic as a block on stderr, then a summary line. It carries every fact the JSON carries, and `tests/onyx-check-cli.test.ts` keeps the two in agreement.
- **JSON** (`--json`): `diagnosticReport` writes one object on stdout, whatever the outcome:

  ```json
  { "schema": "onyx.diagnostics", "schemaVersion": 1, "command": "check", "ok": false, "diagnostics": [] }
  ```

  `schemaVersion` changes only when a change could break a consumer, such as removing or renaming a field or changing its meaning. Adding an optional field, or a new code, doesn't change it.

Exit codes: 0 when no diagnostic is an error, 1 when one is, 2 for a usage error.

## Checks

`onyx check` runs `defaultChecks` (`packages/compiler/src/check.ts`) in order, and `onyx build` (#192) runs the same list. A check is `{ name, prerequisite, run(context) }`. When a `prerequisite` check reports an error, no later check runs. The toolchain check is first and is a prerequisite, because every later check relies on the project-local Core, compiler and CLI being one exact version. The duplicate Core check is second and is also a prerequisite, because checks that compare packages with "the installed Core" (#256 onwards) need exactly one.

To add a check: write it as a `Check`, add it to `defaultChecks` after the toolchain check (after the duplicate Core check if it compares packages with the installed Core), judge versions with `satisfies` from `packages/compiler/src/onyx-packages.ts` so Prerelease Consent applies ([docs/compatibility.md](compatibility.md)), read the installed dependency tree through `context.installedTree()` (never walk `node_modules` yourself; see [ADR-0008](adr/0008-one-installed-tree-walker-identified-by-real-path.md)), add any facts it needs to `CheckContext`, and add its codes below and to `DiagnosticCode` in `packages/compiler/src/codes.ts`. `tests/diagnostic-codes.test.ts` fails if the two lists differ.

## Codes

Append new codes; never renumber, reuse or remove one. `ONYX20xx` is the toolchain and package compatibility ([spec #185](https://github.com/2y22/onyx/issues/185)).

| Code       | Check             | Problem                                                                                                                                                           |
| ---------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ONYX2000` | (runner)          | The Application's package.json is missing or is not valid JSON.                                                                                                   |
| `ONYX2001` | toolchain         | Core, the compiler or the CLI is pinned to a range, tag or other specifier, not an exact version.                                                                 |
| `ONYX2002` | toolchain         | The three are pinned exactly, but to different versions.                                                                                                          |
| `ONYX2003` | toolchain         | The installed three are different versions (stale tools).                                                                                                         |
| `ONYX2004` | toolchain         | The installed version differs from the manifest's exact pin.                                                                                                      |
| `ONYX2005` | toolchain         | The manifest doesn't declare one of the three.                                                                                                                    |
| `ONYX2006` | toolchain         | One of the three is pinned but not installed.                                                                                                                     |
| `ONYX2007` | toolchain         | A CLI from outside the project, at a version other than the project's pin, refuses to check ([ADR-0007](adr/0007-project-local-cli-identified-by-install.md)).    |
| `ONYX2008` | duplicate Core    | More than one physical copy of Core is installed, even at one version. Lists every dependency path to each copy.                                                  |
| `ONYX2009` | Core ranges       | An Onyx package depends on Core but declares no Core range in its `peerDependencies` ([ADR-0009](adr/0009-core-range-is-a-bounded-peer-dependency.md)).           |
| `ONYX2010` | Core ranges       | An Onyx package's Core range is not a semver range with an upper bound, such as `>=1.4.0`, `*` or `workspace:*`.                                                  |
| `ONYX2011` | Core ranges       | The installed Core is outside an Onyx package's Core range.                                                                                                       |
| `ONYX2012` | Core ranges       | Two Onyx packages declare Core ranges that don't overlap, so no one Core satisfies both. Reported once per pair, with both dependency paths in `dependencyPaths`. |
| `ONYX2013` | Onyx dependencies | A required dependency of an Onyx package (in `dependencies`, or a peer not marked optional) is not installed.                                                     |
| `ONYX2014` | Onyx dependencies | An installed Onyx dependency, required or optional, is outside the range the depending Onyx package declares.                                                     |
| `ONYX2015` | Core ranges       | The Application's Prerelease Consent, `onyx.prereleases`, is not a list of package names. It consents to nothing.                                                 |
