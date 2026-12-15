# Package boundaries

The rules every Onyx package follows, whether it's a **First-party Package** or a third-party one. They come from [Onyx — Package boundaries and version compatibility](https://github.com/2y22/onyx/issues/185) § Scope and dependencies and § Defaults and lifecycle. `bun run check:boundaries` (`scripts/boundaries.ts`) enforces them on every workspace package, and `bun run verify` runs it in CI.

## Declare a Package Role

Each package declares its **Package Role** under the `onyx` key of its `package.json`:

```json
{
  "name": "@onyx/persistence",
  "onyx": { "role": "capability" }
}
```

| Role         | For                                                                                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core`       | **Core** alone.                                                                                                                                               |
| `tooling`    | Development and test tooling: the compiler, the CLI, testing utilities, generators and inspection. It never reaches a production install.                     |
| `transport`  | A transport: Bun HTTP, SSE, WebSockets or RPC.                                                                                                                |
| `capability` | Any other optional capability, which is not transport-specific: shared contracts, security, persistence, messaging, schedules, observability, infrastructure. |

A package with no role, or with any other value, fails the check. The rules work only from roles, so a new package is covered as soon as it declares one.

## The rules

Each failure names the package, the offending dependency or import, and the rule ID below.

| Rule ID                    | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `declared-role`            | Every package declares one of the four roles.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `core-minimal`             | Core depends on no other Onyx package, in any dependency field. An **Application** with no HTTP listener, no observability and no tooling can use it.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `public-entry-points`      | A package imports another Onyx package only through an entry point that package's `exports` declares, never its internals. This covers type-only imports, re-exports, dynamic imports and relative paths into another package's directory. Without `exports`, only the package root is public.                                                                                                                                                                                                                                                                   |
| `no-tooling-in-production` | A `core`, `transport` or `capability` package never lists a `tooling` package in `dependencies`, `peerDependencies` or `optionalDependencies`. `devDependencies` are fine, because a consumer's install never follows them.                                                                                                                                                                                                                                                                                                                                      |
| `transports-separate`      | A `capability` package never lists a `transport` package in those fields, so shared contract validation and serialization stay available to every transport. A transport may build on another transport, and tooling may use transports.                                                                                                                                                                                                                                                                                                                         |
| `independently-usable`     | Each `core`, `transport` and `capability` package installs and loads with only Core and its own declared dependencies. The check packs the package and its declared Onyx dependencies, installs it alone into an empty Application with the isolated linker and the hidden fallback removed, and imports each entry point in `exports` (subpath patterns and JSON files are skipped). A package that imports something only a dev dependency or one of its own dependencies declares fails, and so does one whose published `files` leave out a module it loads. |

The dependency rules judge dependencies on other workspace packages. Third-party Onyx packages in an Application's installed tree get the same treatment from [Optional boundaries on real Applications](https://github.com/2y22/onyx/issues/267).

## When a package needs something only internals offer

Fix it with a public **Extension Point**, never with an exception to these rules. First-party and third-party packages get exactly the same surface, so whatever a **First-party Package** needs from Core or another package is something a third-party package will need too. Propose the missing Extension Point (see [Onyx — Extension Points and explicit Integrations](https://github.com/2y22/onyx/issues/186)), add it to the providing package's `exports`, and import it from there.

## Testing the rules

Each rule has fixture packages that break it, in `scripts/boundaries.test.ts`. The tests write them into temporary directories, so they are never workspace packages. Don't add placeholder packages to the workspace to exercise a rule.
