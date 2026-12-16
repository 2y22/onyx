# Framework diagnostics are a versioned report with stable codes, modelled in Core

Every Onyx command reports problems as framework diagnostics whose model lives in **Core** with no dependencies, so an **Application** gets them with no observability package installed. Each carries a stable `ONYXnnnn` code, the authored file, line and column, the responsible declaration, the affected dependency path, installed and required versions, the cause and a concrete fix. `--json` writes one `{ schema: "onyx.diagnostics", schemaVersion, command, ok, diagnostics }` object, and the human output is rendered from the same values, so the two can't drift. Editors, CI and agents will depend on both the codes and the JSON shape, which is why this is hard to reverse: a code is never renumbered or reused, and `schemaVersion` changes only on a change that could break a consumer. The cost is that every new check must register its codes in `docs/diagnostics.md`, which a test enforces. See [`onyx check` rejects a mismatched toolchain, with Core diagnostics](https://github.com/2y22/onyx/issues/255) and [Onyx — Development, build integrity and inspection](https://github.com/2y22/onyx/issues/192) § Failures and diagnostics.

## Considered Options

- **Put the model in the compiler or the CLI.** Rejected: the spec puts diagnostic foundations in Core, and runtime startup validation must report in the same format without development tools on the production path.
- **Build diagnostics on an observability package's log or event types.** Rejected: framework diagnostics must work without observability.
- **Version the JSON with the package version instead of its own schema version.** Rejected: every lockstep release would look like a format change to consumers.
- **Per-check code prefixes (such as `TOOLCHAIN_RANGE`).** Rejected: the prototype and #192 use numbered codes, and names tempt renaming.
