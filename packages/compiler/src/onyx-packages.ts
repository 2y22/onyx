// What makes an installed package an Onyx package, and the range rules every check of one shares.
import { join } from "node:path";
import semver from "semver";
import {
  INSTALLED_DEPENDENCY_FIELDS,
  type InstalledPackage,
  type InstalledTree,
} from "./installed-tree.ts";
import { locateEntry, type ManifestEntry } from "./manifest.ts";
import { TOOLCHAIN } from "./toolchain.ts";

export const CORE = "@onyx/core";

/** Core and the tools the toolchain check pins exactly; they declare no Core range. */
const TOOLCHAIN_NAMES = new Set<string>(TOOLCHAIN.map((t) => t.name));

/** The first installed dependency field that names Core. Naming Core makes a package an Onyx package. */
export function coreField(pkg: InstalledPackage): string | undefined {
  return INSTALLED_DEPENDENCY_FIELDS.find((field) => pkg.manifest[field]?.[CORE] !== undefined);
}

/** Every installed Onyx package other than Core, the compiler and the CLI, in tree order. */
export function onyxPackages(tree: InstalledTree): InstalledPackage[] {
  return tree.packages.filter((pkg) => !TOOLCHAIN_NAMES.has(pkg.name) && coreField(pkg));
}

/** Whether an installed version satisfies a declared range. */
export function satisfies(version: string, range: string): boolean {
  return semver.satisfies(version, range);
}

/** Where `keys` is authored in an installed package's manifest, for a diagnostic. */
export function entryOf(pkg: InstalledPackage, keys: string[]): Partial<ManifestEntry> {
  return locateEntry(join(pkg.dir, "package.json"), pkg.manifestFile, keys) ?? {};
}
