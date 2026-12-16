# Package boundaries follow a Package Role declared under the `onyx` manifest key

Every Onyx package, first-party or third-party, declares its **Package Role** as `onyx.role` in its own `package.json`: `core`, `tooling`, `transport` or `capability`. The boundary rules (Core depends on no other Onyx package, no tooling on production paths, capabilities never depend on transports) are written only in terms of these four roles, so a new package such as the HTTP transport is covered as soon as it declares its role. A package with no role fails. Later Onyx metadata, such as a package's **Core** range, joins the same `onyx` key rather than claiming new top-level fields. Roles are deliberately coarse: persistence, security, messaging, shared contracts and observability are all `capability`, because the rules treat them alike. A rule that needs to tell them apart must add a role, and every package's declaration would then have to be revisited, which is the cost of this choice.

## Considered Options

- **A central list of packages and roles in the root `package.json`, like `onyx.lockstep`.** Rejected: third-party packages have no root to list themselves in, and a published package must carry its role for an Application's installed tree to be checked.
- **Infer the role from the package name or directory.** Rejected: names are provisional and third-party names are outside Onyx's control.
- **One role per capability (persistence, security, http, sse and so on).** Rejected: no rule distinguishes them today, and each new capability would need a vocabulary change.
- **npm `keywords` or another existing field.** Rejected: free-form and shared with search, so a typo would pass silently instead of failing as an unknown role.
