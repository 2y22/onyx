// What makes an installed package an Onyx package, and the rules every check of one shares.
import semver from "semver";
import {
  type DependencyEdge,
  type InstalledPackage,
  type InstalledTree,
  pathLabels,
} from "./installed-tree.ts";
import { locateEntry, type ManifestEntry } from "./manifest.ts";
import { TOOLCHAIN } from "./toolchain.ts";

export const CORE = "@onyx/core";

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

/** Whether an installed version satisfies a declared range. */
export function satisfies(version: string, range: string): boolean {
  return semver.satisfies(version, range);
}

/** The shortest dependency path from the Application to `pkg`, as names. */
export function pathTo(tree: InstalledTree, pkg: InstalledPackage): string[] {
  const [path] = tree.pathsTo(pkg, 1);
  return path ? pathLabels(path) : [tree.root.name, pkg.name];
}

/** Where `keys` is authored in an installed package's manifest, for a diagnostic. */
export function entryOf(pkg: InstalledPackage, keys: string[]): Partial<ManifestEntry> {
  const file = pkg.relativeDir === "." ? "package.json" : `${pkg.relativeDir}/package.json`;
  return locateEntry(`${pkg.dir}/package.json`, file, keys) ?? {};
}
