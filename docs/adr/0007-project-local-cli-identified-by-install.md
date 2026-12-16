# The project-local CLI is the one the project's install resolves to

`onyx check` treats the running CLI as project-local when the real path of its `package.json` is the real path of `node_modules/@onyx/cli/package.json` in the **Application**, which holds under hoisted, isolated and workspace layouts. Any other CLI, such as a global `bun add -g` install, is foreign. A foreign CLI whose version differs from the project's exact CLI pin, or that finds no exact pin, refuses to check. It reports only `ONYX2007` with the command to run the project-local CLI, and none of the project's other problems, because only the CLI version the project pins knows that version's rules. A foreign CLI at exactly the pinned version checks normally, since it runs the same rules. Nothing is ever re-pinned, installed or delegated to automatically. See [`onyx check` rejects a mismatched toolchain, with Core diagnostics](https://github.com/2y22/onyx/issues/255).

## Considered Options

- **Reject every foreign CLI, even at the pinned version.** Rejected: the ticket only rejects one "whose version differs from the project's pins", and same-version rules are identical.
- **Delegate to the project-local CLI automatically.** Rejected: running a different program than the one invoked is a silent substitution, which #185 forbids.
- **Detect a global install by path (`$BUN_INSTALL`, `~/.bun`).** Rejected: it misses other package managers and custom locations; comparing with the project's own install covers them all.
- **Let the foreign CLI report the project's other problems too.** Rejected: a different version's rules could raise or miss problems that the pinned version wouldn't.
