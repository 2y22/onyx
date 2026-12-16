import type { Diagnostic } from "@onyx/core";
import semver from "semver";
import { DiagnosticCode } from "./codes.ts";
import { isBounded } from "./core-ranges.ts";
import type { InstalledPackage, InstalledTree } from "./installed-tree.ts";
import { CORE, coreRange, entryOf, onyxPackages, pathTo } from "./onyx-packages.ts";
import { RegistryUnavailable, type Release, type ReleaseSource } from "./registry.ts";

export async function checkCoreRangeNarrowing(
  { name, version, coreRange }: { name: string; version: string; coreRange: string },
  source: ReleaseSource,
): Promise<{ version: string; coreRange: string } | undefined> {
  const candidate = semver.parse(version);
  if (
    !candidate ||
    candidate.prerelease.length ||
    !candidate.major ||
    (!candidate.minor && !candidate.patch)
  )
    return;
  let previous: Release | undefined;
  for (const release of await source.releases(name)) {
    if (
      release.prerelease ||
      semver.major(release.version) !== candidate.major ||
      !semver.lt(release.version, candidate)
    )
      continue;
    if (!previous || semver.gt(release.version, previous.version)) previous = release;
  }
  if (
    previous?.coreRange &&
    isBounded(previous.coreRange) &&
    dropsStableCore(previous.coreRange, coreRange)
  )
    return { version: previous.version, coreRange: previous.coreRange };
}

function dropsStableCore(previous: string, candidate: string): boolean {
  const before = new semver.Range(previous);
  const after = new semver.Range(candidate);
  const dropped = (version: string) => before.test(version) && !after.test(version);
  if (dropped("0.0.0")) return true;
  // On stable versions a comparator can change truth only at its release or the next patch.
  for (const comparator of [...before.set, ...after.set].flat()) {
    if (!comparator.value) continue;
    const { major, minor, patch } = comparator.semver;
    if (dropped(`${major}.${minor}.${patch}`) || dropped(`${major}.${minor}.${patch + 1}`))
      return true;
  }
  return false;
}

export async function narrowedCoreRanges(tree: InstalledTree, releases: ReleaseSource) {
  const narrowed = new Map<InstalledPackage, Diagnostic>();
  for (const pkg of onyxPackages(tree)) {
    const range = coreRange(pkg);
    if (!range || !isBounded(range)) continue;
    const { name, version } = pkg;
    const previous = await checkCoreRangeNarrowing(
      { name, version, coreRange: range },
      releases,
    ).catch((error) => {
      if (error instanceof RegistryUnavailable) return undefined;
      throw error;
    });
    if (!previous) continue;
    narrowed.set(pkg, narrowingDiagnostic(pkg, range, previous, pathTo(tree, pkg)));
  }
  return narrowed;
}

export function narrowingDiagnostic(
  pkg: InstalledPackage,
  range: string,
  previous: { version: string; coreRange: string },
  path: string[],
): Diagnostic {
  const { name, version } = pkg;
  return {
    code: DiagnosticCode.NarrowedCoreRange,
    severity: "error",
    title: `${name} ${version} narrowed its Core Range to ${range}`,
    path,
    ...entryOf(pkg, ["peerDependencies", CORE]),
    versions: [{ package: name, installed: version }],
    cause: `${name} ${previous.version} supported Core ${previous.coreRange}. Dropping stable Core support requires a major package release.`,
    fix: `Use a release of ${name} that preserves support for ${previous.coreRange}, or ask its maintainers to restore that range.`,
  };
}
