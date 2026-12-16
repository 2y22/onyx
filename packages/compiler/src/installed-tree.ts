// The Application's installed dependency tree, read from node_modules as Bun laid it out.
// Every check that judges installed packages (Core ranges, duplicate Core, evidence, upgrades)
// walks this one tree, so they agree on which packages exist and how the Application reaches them.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";

/** A package.json as installed. Only the fields Onyx reads are typed. */
export interface InstalledManifest {
  name?: unknown;
  version?: unknown;
  onyx?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean } | undefined>;
  optionalDependencies?: Record<string, string>;
  [field: string]: unknown;
}

/** One physical package: installed copies that share a real directory are one package. */
export interface InstalledPackage {
  /** The `name` its manifest declares, which an alias doesn't change. */
  name: string;
  version: string;
  /** The package's real directory. */
  dir: string;
  /** Its package.json, relative to the Application, as diagnostics locate it. */
  manifestFile: string;
  manifest: InstalledManifest;
}

export interface InstalledTree {
  application: InstalledPackage;
  /** Every package the Application reaches through declared dependencies, in breadth-first order. */
  packages: InstalledPackage[];
  /** The package `from` resolves for the dependency `name`, if one is installed. */
  dependency(from: InstalledPackage, name: string): InstalledPackage | undefined;
  /** The shortest dependency path from the Application, as the names each step declares. */
  pathTo(pkg: InstalledPackage): string[];
  /** Every dependency path from the Application that reaches `pkg`, shortest first. */
  pathsTo(pkg: InstalledPackage): string[][];
}

/** The dependency fields an install follows from an installed package. devDependencies never install. */
export const INSTALLED_DEPENDENCY_FIELDS = [
  "dependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

/** The Application's own devDependencies install too, such as the compiler and the CLI. */
const APPLICATION_DEPENDENCY_FIELDS = [...INSTALLED_DEPENDENCY_FIELDS, "devDependencies"] as const;

interface Edge {
  /** The name the parent declares, which is the install name for an alias. */
  name: string;
  to: InstalledPackage;
}

/**
 * Walks the tree installed in `<projectDir>/node_modules`, under the hoisted or the isolated linker.
 * Each declared dependency resolves as Node resolution would from the package's real directory,
 * except through Bun's hidden fallback `node_modules/.bun/node_modules`, which would let a package
 * reach what it never declared. A dependency that resolves to nothing is absent, not an error.
 */
export function walkInstalledTree(projectDir: string): InstalledTree {
  const application = readPackage(projectDir, projectDir);
  if (!application) throw new Error(`${projectDir} has no readable package.json`);
  const byDir = new Map<string, InstalledPackage>([[application.dir, application]]);
  const edges = new Map<InstalledPackage, Edge[]>();
  const firstPath = new Map<InstalledPackage, string[]>([[application, [application.name]]]);
  const packages: InstalledPackage[] = [];

  const queue = [application];
  for (let next = queue.shift(); next; next = queue.shift()) {
    const from = next;
    const fields =
      from === application ? APPLICATION_DEPENDENCY_FIELDS : INSTALLED_DEPENDENCY_FIELDS;
    const out: Edge[] = [];
    for (const name of declaredNames(from.manifest, fields)) {
      const dir = resolvePackageDir(from.dir, name);
      if (!dir) continue;
      let to = byDir.get(dir);
      if (!to) {
        to = readPackage(projectDir, dir);
        if (!to) continue;
        byDir.set(dir, to);
        packages.push(to);
        queue.push(to);
        firstPath.set(to, [...(firstPath.get(from) ?? []), name]);
      }
      out.push({ name, to });
    }
    edges.set(from, out);
  }

  return {
    application,
    packages,
    dependency(from, name) {
      return edges.get(from)?.find((e) => e.name === name)?.to;
    },
    pathTo(pkg) {
      return firstPath.get(pkg) ?? [];
    },
    pathsTo(pkg) {
      const found: string[][] = [];
      const visit = (at: InstalledPackage, path: string[], seen: Set<InstalledPackage>) => {
        for (const edge of edges.get(at) ?? []) {
          if (seen.has(edge.to)) continue;
          const extended = [...path, edge.name];
          if (edge.to === pkg) found.push(extended);
          else visit(edge.to, extended, new Set(seen).add(edge.to));
        }
      };
      visit(application, [application.name], new Set([application]));
      return found.sort((a, b) => a.length - b.length);
    },
  };
}

function declaredNames(manifest: InstalledManifest, fields: readonly string[]): string[] {
  const names = new Set<string>();
  for (const field of fields) {
    const section = manifest[field];
    if (section && typeof section === "object")
      for (const name of Object.keys(section)) names.add(name);
  }
  return [...names];
}

/** Node resolution of `name` from `fromDir`, skipping Bun's hidden fallback. Returns a real path. */
function resolvePackageDir(fromDir: string, name: string): string | undefined {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    if (basename(dir) !== "node_modules" && !isHiddenFallback(dir)) {
      const candidate = join(dir, "node_modules", name);
      if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    }
    if (dirname(dir) === dir) return undefined;
  }
}

/** `node_modules/.bun`, whose own `node_modules` holds the hoisted fallback symlinks. */
function isHiddenFallback(dir: string): boolean {
  return basename(dir) === ".bun" && basename(dirname(dir)) === "node_modules";
}

function readPackage(projectDir: string, dir: string): InstalledPackage | undefined {
  const file = join(dir, "package.json");
  let manifest: InstalledManifest;
  try {
    manifest = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
  if (!manifest || typeof manifest !== "object") return undefined;
  const real = realpathSync(dir);
  return {
    name: typeof manifest.name === "string" ? manifest.name : basename(real),
    version: typeof manifest.version === "string" ? manifest.version : "0.0.0",
    dir: real,
    manifestFile: relative(realpathSync(projectDir), join(real, "package.json"))
      .split(sep)
      .join("/"),
    manifest,
  };
}
