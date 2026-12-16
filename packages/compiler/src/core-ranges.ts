import type { Diagnostic } from "@onyx/core";
import semver from "semver";
import type { Check, ChoiceContext } from "./check.ts";
import { DiagnosticCode } from "./codes.ts";
import { type InstalledPackage, type InstalledTree, pathLabels } from "./installed-tree.ts";
import { locateEntry, MANIFEST_FILE } from "./manifest.ts";
import {
  CORE,
  consentsTo,
  coreEdge,
  coreRange,
  edgeAt,
  entryOf,
  onyxPackages,
  pathTo,
  prereleaseConsent,
  satisfies,
  unconsentedPrerelease,
} from "./onyx-packages.ts";

/**
 * Validates every Onyx package in the installed tree against the one Core the Application
 * installs: each declares a bounded Core range in its peerDependencies (ADR-0009). It reports,
 * and never re-pins, downgrades, disables or installs anything.
 */
export const coreRangesCheck: Check = {
  name: "Core ranges",
  prerequisite: false,
  choices(diagnostic, context) {
    if (diagnostic.code === DiagnosticCode.CoreRangeConflict)
      return choose(
        context,
        (diagnostic.dependencyPaths ?? []).map((p) => p.path),
      );
    if (diagnostic.code === DiagnosticCode.CoreOutOfRange)
      return choose(context, diagnostic.path ? [diagnostic.path] : []);
    return Promise.resolve(undefined);
  },
  run(context) {
    const tree = context.installedTree();
    // The duplicate Core check runs first, so at most one copy is installed.
    const [installedCore] = tree.named(CORE);
    const diagnostics: Diagnostic[] = [];
    if (prereleaseConsent(tree) === "invalid")
      diagnostics.push(invalidConsent(context.projectDir, tree));
    const declared: Declared[] = [];
    for (const pkg of onyxPackages(tree)) {
      const declaration = coreDeclaration(pkg, pathTo(tree, pkg), installedCore);
      if ("code" in declaration) diagnostics.push(declaration);
      else declared.push(declaration);
    }

    const conflicting = new Set<Declared>();
    for (const [i, first] of declared.entries()) {
      for (const second of declared.slice(i + 1)) {
        if (coreRangesOverlap(tree, first.range, second.range)) continue;
        conflicting.add(first).add(second);
        diagnostics.push(conflict(first, second, tree));
      }
    }

    // A package in a conflict is already reported by it, once.
    for (const { pkg, range, core, base } of declared.filter((d) => !conflicting.has(d))) {
      if (core && !satisfies(tree, CORE, core.version, range)) {
        const prerelease = unconsentedPrerelease(tree, CORE, core.version);
        diagnostics.push({
          code: DiagnosticCode.CoreOutOfRange,
          title: `${pkg.name} requires Core ${range}, but Core ${core.version} is installed`,
          ...base,
          versions: [{ package: CORE, installed: core.version, required: range }],
          cause: prerelease
            ? `The installed Core ${core.version} is a prerelease, and the Application has not consented to prereleases of ${CORE}, so it satisfies no range.`
            : `The Application installs one Core, ${core.version}, which is outside the Core range that ${pkg.name} declares.`,
          fix: prerelease
            ? `Install a stable version of Core, the compiler and the CLI in ${range}, or consent by listing "${CORE}" in "onyx": { "prereleases": [...] } in the Application's package.json.`
            : `Upgrade Core, the compiler and the CLI together to one exact version in ${range}, or use a release of ${pkg.name} whose Core range includes ${core.version}.`,
        });
      }
    }
    return diagnostics;
  },
};

function choose(context: ChoiceContext, paths: string[][]) {
  const tree = context.installedTree();
  const moves = paths.flatMap((path) => {
    const edge = edgeAt(tree, path.slice(0, 2));
    return edge ? [{ edge }] : [];
  });
  return context.planner().choose(moves);
}

interface Declared {
  pkg: InstalledPackage;
  range: string;
  core: InstalledPackage | undefined;
  base: Pick<Diagnostic, "severity" | "path" | "location" | "declaration">;
}

/** Two Core ranges that no one Core satisfies, reported once, at a declaration the installed Core misses. */
function conflict(first: Declared, second: Declared, tree: InstalledTree): Diagnostic {
  const core = first.core ?? second.core;
  const at = core && !satisfies(tree, CORE, core.version, first.range) ? first : second;
  // Each chain ends at Core, with the range its last step declares.
  const chain = (d: Declared) => {
    const [path = []] = tree.pathsTo(d.pkg, 1);
    const edge = coreEdge(d.pkg);
    return {
      path: pathLabels(edge ? [...path, edge] : path),
      ...(d.core ? { installed: d.core.version, directory: d.core.relativeDir } : {}),
      required: d.range,
    };
  };
  const [a, b] = [first.pkg.name, second.pkg.name];
  return {
    code: DiagnosticCode.CoreRangeConflict,
    title: `${a} and ${b} require Core ranges that no one Core satisfies`,
    ...at.base,
    ...(core ? { versions: [{ package: CORE, installed: core.version }] } : {}),
    dependencyPaths: [chain(first), chain(second)],
    cause: `${a} requires Core ${first.range} and ${b} requires Core ${second.range}. The ranges don't overlap, and an Application resolves exactly one Core, so no install satisfies both.`,
    fix: `Use releases of ${a} and ${b}, or of the packages that bring them in, whose Core ranges overlap. Installing a second Core never resolves this.`,
  };
}

function invalidConsent(projectDir: string, tree: InstalledTree): Diagnostic {
  const value = (tree.root.manifest.onyx as { prereleases: unknown }).prereleases;
  return {
    code: DiagnosticCode.InvalidPrereleaseConsent,
    severity: "error",
    title: '"onyx.prereleases" must be a list of package names',
    ...(locateEntry(`${projectDir}/${MANIFEST_FILE}`, MANIFEST_FILE, ["onyx", "prereleases"]) ??
      {}),
    cause: `The Application's package.json sets "onyx.prereleases" to ${JSON.stringify(value)}. Prerelease Consent names each package whose prereleases the Application accepts, so no other value is read as consent.`,
    fix: 'Write it as a list, such as "prereleases": ["@onyx/core"], or remove it to accept only stable releases.',
  };
}

export function coreRangesOverlap(tree: InstalledTree, a: string, b: string): boolean {
  return semver.intersects(a, b, { includePrerelease: consentsTo(tree, CORE) });
}

export function conflictingCoreRanges(
  tree: InstalledTree,
  packages: InstalledPackage[],
): Set<InstalledPackage> {
  const bounded = packages.flatMap((pkg) => {
    const range = coreRange(pkg);
    return range !== undefined && isBounded(range) ? [{ pkg, range }] : [];
  });
  const conflicting = new Set<InstalledPackage>();
  for (const [i, a] of bounded.entries()) {
    for (const b of bounded.slice(i + 1)) {
      if (!coreRangesOverlap(tree, a.range, b.range)) conflicting.add(a.pkg).add(b.pkg);
    }
  }
  return conflicting;
}

export function coreRangeIssue(
  tree: InstalledTree,
  pkg: InstalledPackage,
  pkgCore: InstalledPackage | undefined,
  conflicting: ReadonlySet<InstalledPackage>,
): string | undefined {
  const range = coreRange(pkg);
  if (range === undefined) return DiagnosticCode.MissingCoreRange;
  if (!isBounded(range)) return DiagnosticCode.UnboundedCoreRange;
  if (conflicting.has(pkg)) return DiagnosticCode.CoreRangeConflict;
  if (pkgCore && !satisfies(tree, CORE, pkgCore.version, range))
    return DiagnosticCode.CoreOutOfRange;
  return undefined;
}

/** A range is bounded when it is valid semver and every alternative has an upper bound. */
export function isBounded(range: string): boolean {
  if (!semver.validRange(range)) return false;
  return new semver.Range(range).set.every((alternative) =>
    alternative.some(
      (c) => c.operator === "<" || c.operator === "<=" || (c.operator === "" && c.value !== ""),
    ),
  );
}

/** A bounded range to suggest: from the range's own minimum, else from the installed Core, to the next major. */
function suggestRange(range: string | undefined, core: InstalledPackage | undefined): string {
  const min = range && semver.validRange(range) ? semver.minVersion(range) : null;
  const lower =
    min && semver.gt(min, "0.0.0") ? min : (semver.parse(core?.version) ?? semver.parse("1.0.0"));
  if (!lower) return ">=1.0.0 <2.0.0";
  return `>=${lower.major}.${lower.minor}.${lower.patch} <${lower.major + 1}.0.0`;
}

export function coreDeclaration(
  pkg: InstalledPackage,
  path: string[],
  installedCore?: InstalledPackage,
): Declared | Diagnostic {
  const edge = coreEdge(pkg);
  const field = edge?.kind ?? "peerDependencies";
  const core = edge?.target ?? installedCore;
  const range = coreRange(pkg);
  const base = {
    severity: "error" as const,
    path,
    ...entryOf(pkg, [range === undefined ? field : "peerDependencies", CORE]),
  };
  const installed = core ? { installed: core.version } : {};
  if (range === undefined) {
    return {
      code: DiagnosticCode.MissingCoreRange,
      title: `${pkg.name} declares no Core range`,
      ...base,
      versions: [{ package: CORE, ...installed, required: "a bounded range" }],
      cause: edge
        ? `${pkg.name} depends on Core in its ${field} but declares no Core range. Every Onyx package declares the Core versions it supports as a bounded range on ${CORE} in its peerDependencies.`
        : `${pkg.name} must declare the Core versions it supports as a bounded range on ${CORE} in its peerDependencies.`,
      fix: edge
        ? `Use a release of ${pkg.name} that declares "${CORE}": "${suggestRange(undefined, core)}" in its peerDependencies, or ask its maintainers to declare it there instead of in ${field}.`
        : `Declare "${CORE}": "${suggestRange(undefined, core)}" in peerDependencies.`,
    };
  } else if (!isBounded(range)) {
    return {
      code: DiagnosticCode.UnboundedCoreRange,
      title: `${pkg.name} declares the unbounded Core range "${range}"`,
      ...base,
      versions: [{ package: CORE, ...installed, required: range }],
      cause:
        "A Core range must be a semver range with an upper bound, such as >=1.4.0 <2.0.0, so that no future major of Core is assumed to be compatible.",
      fix: `Use a release of ${pkg.name} that declares a bounded range such as "${CORE}": "${suggestRange(range, core)}" in its peerDependencies, or ask its maintainers to.`,
    };
  } else {
    return { pkg, range, core, base };
  }
}
