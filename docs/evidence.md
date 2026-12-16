# Compatibility Evidence

`onyx check` judges each validated relationship as `tested`, `untested` or `conflict` from installed **Compatibility Evidence** ([ADR-0010](adr/0010-compatibility-evidence-ships-with-the-compiler-and-the-package.md)). Only a `conflict` fails; missing evidence, evidence for another Bun version, or a recorded failure keeps a relationship `untested` and discloses the gap or failure.

## Where evidence is read

| File                                                   | May hold                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| `onyx-evidence.json` in the installed `@onyx/compiler` | **Onyx Verification** and Author-reported Results, about any package. |
| `onyx-evidence.json` at an Onyx Package's root         | **Author-reported Results** about that package alone.                 |

Unreadable files or records that violate these trust rules are set aside with an `ONYX2016` warning and count as untested.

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

One record is one run of one package's tests against one exact combination. Writers record only combinations that actually ran. Readers ignore unknown fields; `schemaVersion` changes only on breaking format changes.

| Field          | Required | Meaning                                                                                          |
| -------------- | -------- | ------------------------------------------------------------------------------------------------ |
| `package`      | yes      | The name of the package whose tests ran.                                                         |
| `version`      | yes      | Its exact version.                                                                               |
| `core`         | yes      | The exact Core version it ran with.                                                              |
| `compiler`     | yes      | The exact compiler version, matching `core`.                                                     |
| `cli`          | yes      | The exact CLI version, matching `core`.                                                          |
| `bun`          | yes      | The exact Bun version it ran on.                                                                 |
| `dependencies` | no       | Exact installed versions of every Onyx Package the package declares, by name. Omitted when none. |
| `outcome`      | yes      | `passed` or `failed`.                                                                            |
| `source`       | yes      | `onyx-verification` or `author-reported`.                                                        |
| `run`          | yes      | Identifies the run that produced the result, such as a CI run URL.                               |

## Ecosystem Snapshots

A coordinated release may include an optional `snapshot` object in the compiler's version 1 evidence file (and under `onyx.snapshot` in the compiler manifest) naming the exact passing combination:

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

Only an exact match of Bun, the pinned toolchain and the full set of installed Onyx Packages supplies Onyx Verification from that snapshot. Any difference discloses the packages outside it and falls back to `records`.
