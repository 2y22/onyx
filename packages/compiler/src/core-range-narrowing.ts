import semver from "semver";
import { isBounded } from "./core-ranges.ts";
import type { ReleaseSource } from "./registry.ts";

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
  const previous = (await source.releases(name)).findLast(
    (r) =>
      !r.prerelease &&
      semver.major(r.version) === semver.major(version) &&
      semver.lt(r.version, version),
  );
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
