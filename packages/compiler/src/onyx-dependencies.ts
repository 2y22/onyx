import type { Diagnostic } from "@onyx/core";
import semver from "semver";
import type { Check } from "./check.ts";
import { DiagnosticCode } from "./codes.ts";
import { CORE, coreField, entryOf, onyxPackages, satisfies } from "./onyx-packages.ts";

/**
 * Validates the dependencies each Onyx package declares (ADR-0008). A required dependency
 * (`dependencies`, or a peer not marked optional) must be installed; an optional one
 * (`optionalDependencies`, or an optional peer) may be absent. A dependency that is present must
 * satisfy its range when it is an Onyx package. Only declared dependencies are checked, so two
 * Extensions that don't declare each other are never judged against each other.
 */
export const onyxDependenciesCheck: Check = {
  name: "onyx-dependencies",
  prerequisite: false,
  run(context) {
    const tree = context.tree();
    const diagnostics: Diagnostic[] = [];
    for (const pkg of onyxPackages(tree)) {
      for (const { name, range, field, optional } of declaredDependencies(pkg.manifest)) {
        const base = {
          severity: "error" as const,
          ...entryOf(pkg, [field, name]),
          path: [...tree.pathTo(pkg), name],
        };
        const dependency = tree.dependency(pkg, name);
        if (!dependency) {
          if (optional) continue;
          diagnostics.push({
            code: DiagnosticCode.MissingRequiredDependency,
            title: `${pkg.name} requires ${name}, which is not installed`,
            ...base,
            versions: [{ package: name, required: range }],
            cause: `${pkg.name} declares ${name} ${range} as a required dependency in its ${field}, and nothing installed resolves it.`,
            fix: `Add "${name}" at a version in ${range} to the Application's dependencies, then run bun install.`,
          });
          continue;
        }
        // A spec that is no semver range (a tag, alias, file or git spec) has no range to judge.
        if (!coreField(dependency) || !semver.validRange(range)) continue;
        if (satisfies(dependency.version, range)) continue;
        diagnostics.push({
          code: DiagnosticCode.DependencyOutOfRange,
          title: `${pkg.name} requires ${name} ${range}, but ${dependency.version} is installed`,
          ...base,
          versions: [{ package: name, installed: dependency.version, required: range }],
          cause: `${pkg.name} declares ${name} ${range} in its ${field}, and the installed ${name} ${dependency.version} is outside it.${optional ? " An optional dependency may be absent, but one that is present must satisfy its range." : ""}`,
          fix: `Install a version of ${name} in ${range}, or use a release of ${pkg.name} whose range for it includes ${dependency.version}.`,
        });
      }
    }
    return diagnostics;
  },
};

interface DeclaredDependency {
  name: string;
  range: string;
  field: string;
  optional: boolean;
}

/** Every dependency an installed package declares besides Core, which the Core range check judges. */
function declaredDependencies(manifest: {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean } | undefined>;
}): DeclaredDependency[] {
  const declared = new Map<string, DeclaredDependency>();
  const add = (
    field: string,
    entries: Record<string, string> | undefined,
    optional: (name: string) => boolean,
  ) => {
    for (const [name, range] of Object.entries(entries ?? {})) {
      if (name !== CORE && !declared.has(name))
        declared.set(name, { name, range, field, optional: optional(name) });
    }
  };
  // npm installs an entry of both dependencies and optionalDependencies as optional.
  add("optionalDependencies", manifest.optionalDependencies, () => true);
  add("dependencies", manifest.dependencies, () => false);
  add(
    "peerDependencies",
    manifest.peerDependencies,
    (name) => manifest.peerDependenciesMeta?.[name]?.optional === true,
  );
  return [...declared.values()];
}
