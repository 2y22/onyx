import type { Diagnostic } from "@onyx/core";
import semver from "semver";
import { checkCoreRangeNarrowing, narrowingDiagnostic } from "./core-range-narrowing.ts";
import { coreDeclaration } from "./core-ranges.ts";
import { readPackageTree } from "./installed-tree.ts";
import type { ReleaseSource } from "./registry.ts";

export async function checkPackageRelease(
  dir: string,
  releases: ReleaseSource,
): Promise<Diagnostic[]> {
  const { root } = readPackageTree(dir);
  if (typeof root.manifest.name !== "string" || !root.name.trim() || !semver.valid(root.version))
    throw new Error("Declare a package name and an exact semver version in package.json.");
  const declaration = coreDeclaration(root, [root.name]);
  if ("code" in declaration) return [declaration];
  const previous = await checkCoreRangeNarrowing(
    { name: root.name, version: root.version, coreRange: declaration.range },
    releases,
  );
  return previous ? [narrowingDiagnostic(root, declaration.range, previous, [root.name])] : [];
}
