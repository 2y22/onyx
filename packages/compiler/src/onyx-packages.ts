// What makes an installed package an Onyx package, and the rules every check of one shares.
import semver from "semver";
import {
  type DependencyEdge,
  type InstalledPackage,
  type InstalledTree,
  pathLabels,
} from "./installed-tree.ts";
import { locateEntry, type ManifestEntry } from "./manifest.ts";
import { CLI, COMPILER, CORE, TOOLCHAIN } from "./toolchain.ts";

export { CLI, COMPILER, CORE };

/** Core and the tools the toolchain check pins exactly; they declare no Core range. */
const TOOLCHAIN_NAMES = new Set<string>(TOOLCHAIN.map((t) => t.name));

/** A package's declared dependency on Core. Declaring one makes a package an Onyx package. */
export function coreEdge(pkg: InstalledPackage): DependencyEdge | undefined {
  return pkg.dependencies.find((e) => e.name === CORE);
}

/** Every installed Onyx package other than Core, the compiler and the CLI, in tree order. */
export function onyxPackages(tree: InstalledTree): InstalledPackage[] {
  return tree.packages.filter((pkg) => !TOOLCHAIN_NAMES.has(pkg.name) && coreEdge(pkg));
}

/** The Core range a package declares: its peer dependency on Core (ADR-0009). */
export function coreRange(pkg: InstalledPackage): string | undefined {
  const peers = pkg.manifest.peerDependencies;
  const range =
    peers && typeof peers === "object" ? (peers as Record<string, unknown>)[CORE] : undefined;
  return typeof range === "string" ? range : undefined;
}

/**
 * The Application's Prerelease Consent: `"onyx": { "prereleases": [names] }` in its package.json
 * (ADR-0009). Undefined when absent; "invalid" when written as anything but a list of names,
 * which consents to nothing.
 */
export function prereleaseConsent(
  tree: InstalledTree,
): ReadonlySet<string> | "invalid" | undefined {
  const onyx = tree.root.manifest.onyx;
  if (!onyx || typeof onyx !== "object" || !("prereleases" in onyx)) return undefined;
  const value = (onyx as { prereleases: unknown }).prereleases;
  if (!Array.isArray(value) || !value.every((name) => typeof name === "string")) return "invalid";
  return new Set(value);
}

export function hasPrereleaseConsent(consent: ReadonlySet<string>, name: string): boolean {
  if (consent.has(name)) return true;
  return TOOLCHAIN_NAMES.has(name) && TOOLCHAIN.some((t) => consent.has(t.name));
}

export function consentsTo(tree: InstalledTree, name: string): boolean {
  const consent = prereleaseConsent(tree);
  return consent !== undefined && consent !== "invalid" && hasPrereleaseConsent(consent, name);
}

/**
 * Whether the installed `version` of `name` satisfies a declared range. A prerelease satisfies
 * no range unless the Application consents to prereleases of `name`; with consent it satisfies
 * every range it is inside, as semver's `includePrerelease` reads it.
 */
export function satisfies(
  tree: InstalledTree,
  name: string,
  version: string,
  range: string,
): boolean {
  return satisfiesWithConsent(version, range, consentsTo(tree, name));
}

export function satisfiesWithConsent(version: string, range: string, consented: boolean): boolean {
  if (semver.prerelease(version) && !consented) return false;
  return semver.satisfies(version, range, { includePrerelease: consented });
}

/** Whether a prerelease failed a range only for want of consent. */
export function unconsentedPrerelease(tree: InstalledTree, name: string, version: string): boolean {
  return semver.prerelease(version) !== null && !consentsTo(tree, name);
}

/** The shortest dependency path from the Application to `pkg`, as names. */
export function pathTo(tree: InstalledTree, pkg: InstalledPackage): string[] {
  if (pkg === tree.root) return [pkg.name];
  const [path] = tree.pathsTo(pkg, 1);
  return path ? pathLabels(path) : [tree.root.name, pkg.name];
}

/** Where `keys` is authored in an installed package's manifest, for a diagnostic. */
export function entryOf(
  pkg: InstalledPackage,
  keys: string[],
  sourceDir = pkg.dir,
): Partial<ManifestEntry> {
  const file = pkg.relativeDir === "." ? "package.json" : `${pkg.relativeDir}/package.json`;
  return locateEntry(`${sourceDir}/package.json`, file, keys) ?? {};
}

export function edgeAt(tree: InstalledTree, path: readonly string[]): DependencyEdge | undefined {
  let from: InstalledPackage | undefined = tree.root;
  let found: DependencyEdge | undefined;
  for (const label of path.slice(1)) {
    found = from?.dependencies.find((e) => pathLabels([e])[1] === label);
    if (!found) return undefined;
    from = found.target;
  }
  return found;
}
