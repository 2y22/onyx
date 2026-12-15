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
