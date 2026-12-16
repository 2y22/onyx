import { join } from "node:path";
import type { Diagnostic } from "@onyx/core";
import semver from "semver";
import type { Check } from "./check.ts";
import { DiagnosticCode } from "./codes.ts";
import {
  INSTALLED_DEPENDENCY_FIELDS,
  type InstalledPackage,
  type InstalledTree,
} from "./installed-tree.ts";
import { locateEntry } from "./manifest.ts";
import { TOOLCHAIN } from "./toolchain.ts";

const CORE = "@onyx/core";
/** Core and the tools the toolchain check pins exactly; they declare no Core range. */
const EXEMPT = new Set<string>(TOOLCHAIN.map((t) => t.name));

/**
 * Validates every Onyx package in the installed tree against the one Core the Application
 * installs: each declares a bounded Core range in its peerDependencies (ADR-0008). It reports,
 * and never re-pins, downgrades, disables or installs anything.
 */
export const coreRangesCheck: Check = {
  name: "core-ranges",
  prerequisite: false,
  run(context) {
    const tree = context.tree();
    const appCore = tree.dependency(tree.application, CORE);
    const diagnostics: Diagnostic[] = [];
    const declared: Declared[] = [];
    for (const pkg of tree.packages) {
      if (EXEMPT.has(pkg.name)) continue;
      const field = coreField(pkg);
      if (!field) continue;
      const core = tree.dependency(pkg, CORE) ?? appCore;
      const range = pkg.manifest.peerDependencies?.[CORE];
      const base = {
        severity: "error" as const,
        path: tree.pathTo(pkg),
        ...entry(pkg, [range === undefined ? field : "peerDependencies", CORE]),
      };
      const installed = core ? { installed: core.version } : {};
      if (range === undefined) {
        diagnostics.push({
          code: DiagnosticCode.MissingCoreRange,
          title: `${pkg.name} declares no Core range`,
          ...base,
          versions: [{ package: CORE, ...installed, required: "a bounded range" }],
          cause: `${pkg.name} depends on Core in its ${field} but declares no Core range. Every Onyx package declares the Core versions it supports as a bounded range on ${CORE} in its peerDependencies.`,
          fix: `Use a release of ${pkg.name} that declares "${CORE}": "${suggestRange(undefined, core)}" in its peerDependencies, or ask its maintainers to declare it there instead of in ${field}.`,
        });
      } else if (!isBounded(range)) {
        diagnostics.push({
          code: DiagnosticCode.UnboundedCoreRange,
          title: `${pkg.name} declares the unbounded Core range "${range}"`,
          ...base,
          versions: [{ package: CORE, ...installed, required: range }],
          cause:
            "A Core range must be a semver range with an upper bound, such as >=1.4.0 <2.0.0, so that no future major of Core is assumed to be compatible.",
          fix: `Use a release of ${pkg.name} that declares a bounded range such as "${CORE}": "${suggestRange(range, core)}" in its peerDependencies, or ask its maintainers to.`,
        });
      } else {
        declared.push({ pkg, range, core, base });
      }
    }

    const conflicting = new Set<Declared>();
    for (const [i, first] of declared.entries()) {
      for (const second of declared.slice(i + 1)) {
        if (semver.intersects(first.range, second.range)) continue;
        conflicting.add(first).add(second);
        diagnostics.push(conflict(first, second, tree));
      }
    }

    // A package in a conflict is already reported by it, once.
    for (const { pkg, range, core, base } of declared.filter((d) => !conflicting.has(d))) {
      if (core && !satisfies(core.version, range)) {
        diagnostics.push({
          code: DiagnosticCode.CoreOutOfRange,
          title: `${pkg.name} requires Core ${range}, but Core ${core.version} is installed`,
          ...base,
          versions: [{ package: CORE, installed: core.version, required: range }],
          cause: `The Application installs one Core, ${core.version}, which is outside the Core range that ${pkg.name} declares.`,
          fix: `Upgrade Core, the compiler and the CLI together to one exact version in ${range}, or use a release of ${pkg.name} whose Core range includes ${core.version}.`,
        });
      }
    }
    return diagnostics;
  },
};

interface Declared {
  pkg: InstalledPackage;
  range: string;
  core: InstalledPackage | undefined;
  base: Pick<Diagnostic, "severity" | "path" | "location" | "declaration">;
}

/** Two Core ranges that no one Core satisfies, reported once, at a declaration the installed Core misses. */
function conflict(first: Declared, second: Declared, tree: InstalledTree): Diagnostic {
  const core = first.core ?? second.core;
  const at = core && !satisfies(core.version, first.range) ? first : second;
  const fact = (d: Declared) => ({
    package: CORE,
    ...(d.core ? { installed: d.core.version } : {}),
    required: d.range,
    path: tree.pathTo(d.pkg),
  });
  const [a, b] = [first.pkg.name, second.pkg.name];
  return {
    code: DiagnosticCode.CoreRangeConflict,
    title: `${a} and ${b} require Core ranges that no one Core satisfies`,
    ...at.base,
    versions: [fact(first), fact(second)],
    cause: `${a} requires Core ${first.range} and ${b} requires Core ${second.range}. The ranges don't overlap, and an Application resolves exactly one Core, so no install satisfies both.`,
    fix: `Use releases of ${a} and ${b}, or of the packages that bring them in, whose Core ranges overlap. Installing a second Core never resolves this.`,
  };
}

/** The first installed dependency field that names Core, which makes the package an Onyx package. */
function coreField(pkg: InstalledPackage): string | undefined {
  return INSTALLED_DEPENDENCY_FIELDS.find((field) => pkg.manifest[field]?.[CORE] !== undefined);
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

function satisfies(version: string, range: string): boolean {
  return semver.satisfies(version, range);
}

/** A bounded range to suggest: from the range's own minimum, else from the installed Core, to the next major. */
function suggestRange(range: string | undefined, core: InstalledPackage | undefined): string {
  const min = range && semver.validRange(range) ? semver.minVersion(range) : null;
  const lower =
    min && semver.gt(min, "0.0.0") ? min : (semver.parse(core?.version) ?? semver.parse("1.0.0"));
  if (!lower) return ">=1.0.0 <2.0.0";
  return `>=${lower.major}.${lower.minor}.${lower.patch} <${lower.major + 1}.0.0`;
}

function entry(pkg: InstalledPackage, keys: string[]) {
  return locateEntry(join(pkg.dir, "package.json"), pkg.manifestFile, keys) ?? {};
}
