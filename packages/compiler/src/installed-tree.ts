// The Application's installed dependency tree, read from node_modules as Bun laid it out.
// It is the one walker every compatibility check shares (spec #185): it works the same under
// the hoisted and isolated linkers, because it follows Node resolution from each package's real
// path and identifies a package by that real path, not by its install name.
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

/** The dependency fields a package's install follows. Only the Application's own devDependencies count. */
export type DependencyKind =
  "dependencies" | "devDependencies" | "optionalDependencies" | "peerDependencies";

const PACKAGE_KINDS = ["dependencies", "optionalDependencies", "peerDependencies"] as const;
const ROOT_KINDS = ["dependencies", "devDependencies", "optionalDependencies"] as const;

/** One physical package: one real directory, so one module instance at run time. */
export interface InstalledPackage {
  /** The `name` in its package.json, which an alias install name doesn't change. */
  name: string;
  version: string;
  /** The real path of its directory. */
  dir: string;
  /** `dir` relative to the Application, or absolute when it lies outside it. */
  relativeDir: string;
  /** Its package.json as parsed. */
  manifest: Record<string, unknown>;
  /** Its declared dependencies, in manifest order, each resolved where the install put it. */
  dependencies: DependencyEdge[];
}

/** One declared dependency of a package, and the installed package it resolves to. */
export interface DependencyEdge {
  from: InstalledPackage;
  /** The install name, as declared, which differs from the target's `name` for an alias. */
  name: string;
  /** The declared spec, as written. */
  spec: string;
  kind: DependencyKind;
  /** An optional dependency or an optional peer, which may be absent. */
  optional: boolean;
  /** Undefined when the dependency is not installed where the package can resolve it. */
  target: InstalledPackage | undefined;
}

/** The edges from the Application to a package, in order. */
export type DependencyPath = readonly DependencyEdge[];

export interface InstalledTree {
  /** The Application itself. */
  root: InstalledPackage;
  /** Every package reachable from the Application, once each, in breadth-first order. */
  packages: readonly InstalledPackage[];
  /** Every physical copy of the package called `name`, aliases included. */
  named(name: string): InstalledPackage[];
  /**
   * The simple paths from the Application to `target`, shortest first, at most `limit` of them.
   * A large tree can reach a package along very many paths, so ask for one more than you show.
   */
  pathsTo(target: InstalledPackage, limit?: number): DependencyPath[];
}

/** Reads the tree installed in `projectDir`, or throws if its package.json can't be read. */
export function readInstalledTree(projectDir: string): InstalledTree {
  return walk(projectDir, true);
}
export function readPackageTree(dir: string) {
  return walk(dir, false);
}
function walk(projectDir: string, application: boolean): InstalledTree {
  const rootDir = realpathSync(projectDir);
  const byDir = new Map<string, InstalledPackage>();
  const load = (dir: string): InstalledPackage | undefined => {
    const known = byDir.get(dir);
    if (known) return known;
    const manifest = readJson(join(dir, "package.json"));
    if (!manifest) return undefined;
    const pkg: InstalledPackage = {
      name: typeof manifest.name === "string" ? manifest.name : basename(dir),
      version: typeof manifest.version === "string" ? manifest.version : "",
      dir,
      relativeDir: relativeTo(rootDir, dir),
      manifest,
      dependencies: [],
    };
    byDir.set(dir, pkg);
    return pkg;
  };

  const root = load(rootDir);
  if (!root) throw new Error(`${join(projectDir, "package.json")} cannot be read`);
  const packages: InstalledPackage[] = [];
  const queue: InstalledPackage[] = [root];
  const seen = new Set<InstalledPackage>([root]);
  while (queue.length > 0) {
    const pkg = queue.shift() as InstalledPackage;
    if (pkg !== root) packages.push(pkg);
    for (const { name, spec, kind, optional } of declared(pkg, application && pkg === root)) {
      const found = resolvePackageDir(pkg.dir, name);
      const target = found === undefined ? undefined : load(found);
      pkg.dependencies.push({ from: pkg, name, spec, kind, optional, target });
      if (target && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }

  const dependents = new Map<InstalledPackage, DependencyEdge[]>();
  for (const pkg of [root, ...packages]) {
    for (const edge of pkg.dependencies) {
      if (!edge.target) continue;
      dependents.set(edge.target, [...(dependents.get(edge.target) ?? []), edge]);
    }
  }

  return {
    root,
    packages,
    named: (name) => packages.filter((p) => p.name === name),
    pathsTo(target, limit = Number.POSITIVE_INFINITY) {
      const found: DependencyEdge[][] = [];
      // Walk back from the target, so only its ancestors are visited.
      const walk = (pkg: InstalledPackage, suffix: DependencyEdge[], on: Set<InstalledPackage>) => {
        if (pkg === root) {
          found.push(suffix);
          return;
        }
        for (const edge of dependents.get(pkg) ?? []) {
          if (found.length >= limit) return;
          if (on.has(edge.from)) continue;
          on.add(edge.from);
          walk(edge.from, [edge, ...suffix], on);
          on.delete(edge.from);
        }
      };
      walk(target, [], new Set([target]));
      return found.sort((a, b) => a.length - b.length);
    },
  };
}

/** A path as names from the Application, with an alias shown as `alias (name)`. */
export function pathLabels(path: DependencyPath): string[] {
  const [first] = path;
  if (!first) return [];
  return [
    first.from.name,
    ...path.map((e) =>
      e.target && e.target.name !== e.name ? `${e.name} (${e.target.name})` : e.name,
    ),
  ];
}

function declared(pkg: InstalledPackage, isRoot: boolean) {
  const meta = record(pkg.manifest.peerDependenciesMeta);
  const seen = new Set<string>();
  const edges: { name: string; spec: string; kind: DependencyKind; optional: boolean }[] = [];
  for (const kind of isRoot ? ROOT_KINDS : PACKAGE_KINDS) {
    for (const [name, spec] of Object.entries(record(pkg.manifest[kind]))) {
      // A package may list one dependency in several fields; the first one decides.
      if (typeof spec !== "string" || seen.has(name)) continue;
      seen.add(name);
      const optional =
        kind === "optionalDependencies" ||
        (kind === "peerDependencies" && record(meta[name]).optional === true);
      edges.push({ name, spec, kind, optional });
    }
  }
  return edges;
}

/**
 * Node resolution of a package directory: `node_modules/<name>` in `fromDir` and each ancestor.
 * It skips Bun's hidden fallback, `node_modules/.bun/node_modules`, which links whatever was
 * hoisted, so a package there is not one the dependent's install provides.
 */
function resolvePackageDir(fromDir: string, name: string): string | undefined {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const isFallback = basename(dir) === ".bun" && basename(dirname(dir)) === "node_modules";
    if (basename(dir) !== "node_modules" && !isFallback) {
      try {
        return realpathSync(join(dir, "node_modules", name));
      } catch {
        // Not installed here; look further up.
      }
    }
    if (dirname(dir) === dir) return undefined;
  }
}

function relativeTo(rootDir: string, dir: string): string {
  const rel = relative(rootDir, dir);
  if (rel === "") return ".";
  if (rel.startsWith("..") || isAbsolute(rel)) return dir;
  return rel.split(sep).join("/");
}

function readJson(path: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(readFileSync(path, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
