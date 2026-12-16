import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

export type DependencyKind =
  "dependencies" | "devDependencies" | "optionalDependencies" | "peerDependencies";

const PACKAGE_KINDS = ["dependencies", "optionalDependencies", "peerDependencies"] as const;
const ROOT_KINDS = ["dependencies", "devDependencies", "optionalDependencies"] as const;

export interface InstalledPackage {
  name: string;
  version: string;
  dir: string;
  relativeDir: string;
  manifest: Record<string, unknown>;
  dependencies: DependencyEdge[];
}

export interface DependencyEdge {
  from: InstalledPackage;
  name: string;
  spec: string;
  kind: DependencyKind;
  optional: boolean;
  target: InstalledPackage | undefined;
}

export type DependencyPath = readonly DependencyEdge[];

export interface InstalledTree {
  root: InstalledPackage;
  packages: readonly InstalledPackage[];
  named(name: string): InstalledPackage[];
  pathsTo(target: InstalledPackage, limit?: number): DependencyPath[];
}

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

function resolvePackageDir(fromDir: string, name: string): string | undefined {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const isFallback = basename(dir) === ".bun" && basename(dirname(dir)) === "node_modules";
    if (basename(dir) !== "node_modules" && !isFallback) {
      try {
        return realpathSync(join(dir, "node_modules", name));
      } catch {}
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
