import { mkdirSync, symlinkSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { writeJson } from "./fixture-workspace.ts";

/** A package.json as written into a fixture. */
export interface PackageSpec {
  name: string;
  version?: string;
  onyx?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  optionalDependencies?: Record<string, string>;
}

export interface TreeSpec {
  application: PackageSpec;
  /** Real package directories, relative to the Application, such as `node_modules/a/node_modules/x`. */
  installed: Record<string, PackageSpec>;
  /** Symlinks, relative to the Application, to an installed directory, as the isolated linker makes them. */
  links?: Record<string, string>;
}

/**
 * Writes an installed dependency tree by hand, laid out as Bun 1.4.5 lays it out (hoisted nesting,
 * or isolated symlinks into `node_modules/.bun`), so a test never runs an install or reaches a registry.
 */
export function writeTree(dir: string, spec: TreeSpec): void {
  writeJson(join(dir, "package.json"), { private: true, type: "module", ...spec.application });
  for (const [path, manifest] of Object.entries(spec.installed)) {
    mkdirSync(join(dir, path), { recursive: true });
    writeJson(join(dir, path, "package.json"), { version: "1.0.0", ...manifest });
  }
  for (const [path, target] of Object.entries(spec.links ?? {})) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    symlinkSync(relative(dirname(join(dir, path)), join(dir, target)), join(dir, path), "dir");
  }
}
