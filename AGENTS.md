## Agent skills

### Issue tracker

GitHub Issues for this repo, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default label names: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Verification

`bun run verify` is the definition of green: it is exactly what CI runs. See `README.md` § Verify.

- Bun is pinned exactly in `packageManager`, and `verify` fails on any other Bun.
- Change the versions of Core, the compiler and the CLI only with `bun run release:bump`. Never edit them by hand, because they move in lockstep and `bun.lock` must follow.

## Coding standards

Before writing or editing code, read [CODING_STANDARDS.md](CODING_STANDARDS.md).

## Documentation

Most code changes do not need a documentation change. Agents can read the code.

- Do not document every feature, enumerate fields or methods, narrate control flow, maintain file catalogs, or append PR summaries. Types, tests, and code already record the implementation. The glossary defines shared vocabulary; it is not a feature index.
- When a documented decision or constraint changes, rewrite or remove the affected text. Do not append another account of the new behavior. A new internal page needs a distinct, durable reason to exist.
- Do not mention GitHub issues or pull requests in documentation. Docs should stand on their own without tracking references.
