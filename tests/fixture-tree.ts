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

export interface OnyxApplicationSpec {
  /** The exact version Core, the compiler and the CLI are pinned and installed at. */
  core: string;
  /** The Application's own dependencies besides Core. */
  dependencies?: Record<string, string>;
  /** The Application's `onyx` key. */
  onyx?: unknown;
  /** Further installed packages, hoisted under `node_modules`, keyed by directory. */
  installed?: Record<string, PackageSpec>;
}

/**
 * An Application whose toolchain passes, with Core, the compiler and the CLI at one exact
 * version, plus the given Onyx and other packages installed by hand under the hoisted layout.
 */
export function writeOnyxApplication(dir: string, spec: OnyxApplicationSpec): void {
  writeTree(dir, {
    application: {
      name: "fixture-application",
      ...(spec.onyx === undefined ? {} : { onyx: spec.onyx }),
      dependencies: { "@onyx/core": spec.core, ...spec.dependencies },
      devDependencies: { "@onyx/compiler": spec.core, "@onyx/cli": spec.core },
    },
    installed: {
      "node_modules/@onyx/core": { name: "@onyx/core", version: spec.core },
      "node_modules/@onyx/compiler": { name: "@onyx/compiler", version: spec.core },
      "node_modules/@onyx/cli": { name: "@onyx/cli", version: spec.core },
      ...spec.installed,
    },
  });
}

/** An Onyx package: one that declares its Core range as a peer dependency on Core. */
export function onyxPackage(
  name: string,
  coreRange: string,
  extra: Partial<PackageSpec> = {},
): PackageSpec {
  return {
    name,
    ...extra,
    peerDependencies: { "@onyx/core": coreRange, ...extra.peerDependencies },
  };
}

/** Application → A → X requires >=1.4.0 <2.0.0 while Application → B → Y requires >=2.0.0 <3.0.0. */
export function contradiction(core = "1.5.0"): OnyxApplicationSpec {
  return {
    core,
    dependencies: { "@acme/a": "1.0.0", "@acme/b": "1.0.0" },
    installed: {
      "node_modules/@acme/a": { name: "@acme/a", dependencies: { "@acme/x": "1.0.0" } },
      "node_modules/@acme/b": { name: "@acme/b", dependencies: { "@acme/y": "1.0.0" } },
      "node_modules/@acme/x": onyxPackage("@acme/x", ">=1.4.0 <2.0.0"),
      "node_modules/@acme/y": onyxPackage("@acme/y", ">=2.0.0 <3.0.0"),
    },
  };
}
