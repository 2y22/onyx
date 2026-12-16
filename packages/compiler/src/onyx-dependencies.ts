import type { Diagnostic } from "@onyx/core";
import semver from "semver";
import type { Check, ChoiceContext } from "./check.ts";
import { DiagnosticCode } from "./codes.ts";
import type { InstalledPackage, InstalledTree } from "./installed-tree.ts";
import {
  CORE,
  consentsTo,
  coreEdge,
  edgeAt,
  entryOf,
  onyxPackages,
  pathTo,
  satisfies,
  satisfiesWithConsent,
} from "./onyx-packages.ts";
import type { Release } from "./registry.ts";

export const onyxDependenciesCheck: Check = {
  name: "Onyx dependencies",
  prerequisite: false,
  choices: requirementChoices,
  run(context) {
    const tree = context.installedTree();
    return onyxPackages(tree).flatMap((pkg) => dependencyDiagnostics(tree, pkg));
  },
};

async function requirementChoices(diagnostic: Diagnostic, context: ChoiceContext) {
  const missing = diagnostic.code === DiagnosticCode.MissingRequiredDependency;
  if (!missing && diagnostic.code !== DiagnosticCode.DependencyOutOfRange) return undefined;
  const tree = context.installedTree();
  const required = edgeAt(tree, diagnostic.path ?? []);
  if (!required) return undefined;
  const planner = context.planner();
  const name = required.target?.name ?? required.name;
  const inRange = (release: Release) => satisfies(tree, name, release.version, required.spec);
  const owner = planner.ownerOf(required.from);
  const direct = tree.root.dependencies.find((e) => e.target && e.target === required.target);
  const moves = missing
    ? [{ edge: required, accept: inRange }]
    : [...(direct ? [{ edge: direct, accept: inRange }] : []), ...(owner ? [{ edge: owner }] : [])];
  return planner.choose(moves, { coreOnly: false, otherwise: owner ? [owner] : [] });
}

export function dependencyDiagnostics(
  tree: InstalledTree,
  pkg: InstalledPackage,
  sourceDir?: string,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  for (const { name, spec: range, kind, optional, target } of pkg.dependencies) {
    if (name === CORE) continue;
    const base = {
      severity: "error" as const,
      ...entryOf(pkg, [kind, name], sourceDir),
      path: [...pathTo(tree, pkg), name],
    };
    if (!target) {
      if (optional) continue;
      diagnostics.push({
        code: DiagnosticCode.MissingRequiredDependency,
        title: `${pkg.name} requires ${name}, which is not installed`,
        ...base,
        versions: [{ package: name, required: range }],
        cause: `${pkg.name} declares ${name} ${range} as a required dependency in its ${kind}, and nothing installed resolves it.`,
        fix: `Add "${name}" at a version in ${range} to the Application's dependencies, then run bun install.`,
      });
      continue;
    }
    if (!coreEdge(target) || !semver.validRange(range)) continue;
    if (satisfiesWithConsent(target.version, range, pkg !== tree.root && consentsTo(tree, name)))
      continue;
    diagnostics.push({
      code: DiagnosticCode.DependencyOutOfRange,
      title: `${pkg.name} requires ${name} ${range}, but ${target.version} is installed`,
      ...base,
      versions: [{ package: name, installed: target.version, required: range }],
      cause: `${pkg.name} declares ${name} ${range} in its ${kind}, and the installed ${name} ${target.version} is outside it.${optional ? " An optional dependency may be absent, but one that is present must satisfy its range." : ""}`,
      fix: `Install a version of ${name} in ${range}, or use a release of ${pkg.name} whose range for it includes ${target.version}.`,
    });
  }
  return diagnostics;
}
