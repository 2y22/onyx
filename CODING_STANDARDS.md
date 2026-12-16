# Coding standards

The standards every code change in this repository follows. Read them as instructions.

## No comments

Code explains itself through names and structure. A comment is allowed only
for:

1. **Tool directives**: Biome suppressions
   (`// biome-ignore lint/<group>/<rule>: <reason>`, `// biome-ignore-all`,
   `// biome-ignore-start` … `// biome-ignore-end`), `@ts-expect-error`,
   `@deprecated` tags (TypeScript reads them), `/// <reference>` lines and
   shebangs (`#!/usr/bin/env bun`).
2. **Workarounds**: code shaped by an outside constraint, such as a library bug
   or a runtime quirk, that would look wrong without its reason.
3. **Code that cannot be made clear**: when rewriting cannot remove the
   confusion, the comment says why, never what.

When code is confusing, rewrite it first. A comment is the last resort, not
the fix.

Generated files stay as generated.
