# Compatibility Evidence and Compatibility Verdicts

`onyx check` gives a **Compatibility Verdict** to every relationship it validates: each **Onyx Package** against **Core**, and against each Onyx Package it declares. The verdict comes from **Compatibility Evidence**, which records exactly which versions were tested together. The rules come from [Onyx — Package boundaries and version compatibility](https://github.com/2y22/onyx/issues/185) § Compatibility and upgrades and [Evidence verdicts](https://github.com/2y22/onyx/issues/258). Where `onyx check` reads evidence is [ADR-0010](adr/0010-compatibility-evidence-ships-with-the-compiler-and-the-package.md).

## Verdicts

| Verdict    | When                                                                                                                                              | Fails? |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `tested`   | A passing record matches the exact combination, and none records a failure. Every passing source is named.                                        | no     |
| `untested` | The declared ranges are satisfied, but no passing record matches, or one records a failure. The gap is disclosed.                                 | no     |
| `conflict` | A Core Range or Onyx dependency rule fails ([docs/compatibility.md](compatibility.md)). The verdict lists the codes of the errors that report it. | yes    |

- **The combination** is exact: the Onyx Package's version, the installed Core, compiler and CLI, the **running Bun**, and the installed version of every Onyx Package it declares. Every relationship of one package shares its combination's verdict, unless that relationship is itself a conflict.
- **Missing evidence** is untested, never a failure. So is evidence for another Bun: the gap names the Bun versions it covers.
- **A recorded failure** for the exact combination keeps it untested, even when another record passed, and is listed in `recordedFailures`. On its own it never fails the check, because only conflicts fail.
- **Conflicts fail whatever the evidence says.** No evidence turns a conflict into a pass.
- When the toolchain or duplicate Core check fails, no relationship is validated and no verdict is given.

The verdicts appear as `compatibility.relationships` in `onyx check --json` and as a block on stdout in the human output:

```
Compatibility on Bun 1.4.5:
  tested    @acme/persistence 1.0.0 → @onyx/core 1.5.0 (required >=1.4.0 <2.0.0)
    author-reported, not Onyx verification: https://ci.example/acme/7 in node_modules/@acme/persistence/onyx-evidence.json
  untested  @acme/jobs 1.0.0 → @onyx/core 1.5.0 (required 1.x)
    gap: no evidence records @acme/jobs 1.0.0 with Core 1.5.0, compiler 1.5.0, CLI 1.5.0 on Bun 1.4.5
onyx check: no problems found; 1 relationship tested, 1 untested.
```

Each relationship is `{ package, version, dependency, installed?, required?, path, verdict }`, plus `evidence` (tested), `gap` and `recordedFailures` (untested) or `codes` (conflict). Each citation is `{ source, run, file }`.

## Ecosystem Snapshots

A coordinated release identifies its **Ecosystem Snapshot** by its lockstep version. The compiler's version 1 evidence file can carry one optional `snapshot` alongside `records`. It names the passing integration run, the running Bun and exact versions, for example

```json
{
  "core": "1.5.0",
  "compiler": "1.5.0",
  "cli": "1.5.0",
  "bun": "1.4.5",
  "packages": { "@onyx/jobs": "2.0.0" },
  "run": "https://github.com/2y22/onyx/actions/runs/9"
}
```

Only an exact match of Bun, the pinned toolchain and the entire set of installed Onyx Package names and versions supplies Onyx Verification from this run. Conflicts and recorded failures still take precedence. With any difference, `compatibility.snapshot.outside` lists changed, missing and extra versions and the usual relationship evidence decides each verdict. A subset has no claim to have run together.

The release command also copies the same value to `onyx.snapshot` in the compiler manifest. This lets upgrade and starter tooling retrieve an older release through `releaseSnapshot(source, version)` from `@onyx/compiler` without installing it. It returns `undefined` for missing, invalid or mismatched metadata and propagates registry outages. Callers select the exact version under the Application's Prerelease Consent rules. Offline checks trust only the installed compiler evidence ([ADR-0010](adr/0010-compatibility-evidence-ships-with-the-compiler-and-the-package.md)).

## Where evidence is read

`onyx check` reads evidence only from installed files. The [Core Range history check](compatibility.md#preserve-stable-core-support) separately consults the registry for published declarations.

| File                                                   | May hold                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| `onyx-evidence.json` in the installed `@onyx/compiler` | **Onyx Verification** and Author-reported Results, about any package. |
| `onyx-evidence.json` at an Onyx Package's root         | **Author-reported Results** about that package alone.                 |

`onyx check` sets aside, with an `ONYX2016` warning, a file it can't read and any record that breaks these rules. A package's file can't claim Onyx Verification, and it can't report on another package. What was set aside counts as untested.

## Format, version 1

```json
{
  "schema": "onyx.evidence",
  "schemaVersion": 1,
  "records": [
    {
      "package": "@acme/persistence",
      "version": "1.0.0",
      "core": "1.5.0",
      "compiler": "1.5.0",
      "cli": "1.5.0",
      "bun": "1.4.5",
      "dependencies": { "@acme/sql": "1.2.0" },
      "outcome": "passed",
      "source": "onyx-verification",
      "run": "https://github.com/2y22/onyx/actions/runs/1"
    }
  ]
}
```

One record is one run of one package's tests against one exact combination.

| Field          | Required | Meaning                                                                                                                                                                    |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package`      | yes      | The name of the package whose tests ran.                                                                                                                                   |
| `version`      | yes      | Its exact version.                                                                                                                                                         |
| `core`         | yes      | The exact Core version it ran with.                                                                                                                                        |
| `compiler`     | yes      | The exact compiler version, the one matching `core`.                                                                                                                       |
| `cli`          | yes      | The exact CLI version, the one matching `core`.                                                                                                                            |
| `bun`          | yes      | The exact Bun version it ran on.                                                                                                                                           |
| `dependencies` | no       | The exact version of every Onyx Package the package declares that was installed for the run, by name. Missing means none. It must match the Application's install exactly. |
| `outcome`      | yes      | `passed` or `failed`.                                                                                                                                                      |
| `source`       | yes      | `onyx-verification` or `author-reported`.                                                                                                                                  |
| `run`          | yes      | Identifies the run that produced the result, such as a CI run URL.                                                                                                         |

- **Writers** (the release matrix of [ADR-0012](adr/0012-release-matrix-tests-a-package-source-against-core-combinations.md), the Ecosystem Snapshots of #261 and the conformance suite of #263) record only combinations that actually ran, one record per run, through `recordEvidence`. A writer never records a combination that didn't run.
- **Readers** ignore unknown fields, so a later addition, such as an Ecosystem Snapshot, is an optional field and keeps `schemaVersion` 1. A record missing a required field, or with one of the wrong type, is set aside.
- `schemaVersion` changes only when a change could break a reader or a writer, such as removing a field or changing its meaning. A compiler reads only the version it knows. It sets aside a file in any other version, and everything in it counts as untested.
- The types and validator are `EvidenceFile`, `EvidenceRecord` and `parseEvidence` from `@onyx/compiler`.
