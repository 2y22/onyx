import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { workspaceMembers } from "./lockstep.ts";

export const ROLES = ["core", "tooling", "transport", "capability"] as const;
export type PackageRole = (typeof ROLES)[number];

export type BoundaryRule =
  | "declared-role"
  | "core-minimal"
  | "public-entry-points"
  | "no-tooling-in-production"
  | "transports-separate"
  | "independently-usable";

export interface BoundaryViolation {
  rule: BoundaryRule;
  package: string;
  /** The offending dependency, import or field. */
  offender: string;
  message: string;
}

interface Manifest {
  name: string;
  onyx?: { role?: string };
  exports?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

interface WorkspacePackage {
  path: string;
  manifest: Manifest;
  role: PackageRole | undefined;
}

/** The fields a consumer's install follows, and so the package's production path. */
const PRODUCTION_DEPENDENCY_FIELDS = [
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

const ALL_DEPENDENCY_FIELDS = [
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
  "devDependencies",
] as const;

export function checkBoundaries(root: string): BoundaryViolation[] {
  const packages = readWorkspace(root);
  const byName = new Map(packages.map((pkg) => [pkg.manifest.name, pkg]));
  const violations: BoundaryViolation[] = [];
  const report = (rule: BoundaryRule, pkg: WorkspacePackage, offender: string, why: string) =>
    violations.push({
      rule,
      package: pkg.manifest.name,
      offender,
      message: `${pkg.manifest.name} (${pkg.path}) breaks ${rule}: ${why}`,
    });

  for (const pkg of packages) {
    if (!pkg.role) {
      report(
        "declared-role",
        pkg,
        "onyx.role",
        `"onyx.role" in its package.json is ${JSON.stringify(pkg.manifest.onyx?.role)}; declare one of ${ROLES.join(", ")}.`,
      );
      continue;
    }
    for (const field of ALL_DEPENDENCY_FIELDS) {
      for (const name of Object.keys(pkg.manifest[field] ?? {})) {
        const target = byName.get(name);
        if (!target || target === pkg) continue;
        if (pkg.role === "core") {
          report(
            "core-minimal",
            pkg,
            name,
            `Core must depend on no other Onyx package, but its ${field} lists ${name}.`,
          );
          continue;
        }
        if (!isProductionField(field) || pkg.role === "tooling") continue;
        if (target.role === "tooling") {
          report(
            "no-tooling-in-production",
            pkg,
            name,
            `a ${pkg.role} package ships to production, so its ${field} must not list ${name}, which is tooling. Move it to devDependencies.`,
          );
        } else if (target.role === "transport" && pkg.role === "capability") {
          report(
            "transports-separate",
            pkg,
            name,
            `a capability package is not transport-specific, so its ${field} must not list ${name}, which is a transport. Every transport must be able to use it.`,
          );
        }
      }
    }
    for (const { file, line, specifier } of importsOf(root, pkg)) {
      const crossing = crossedBoundary(root, pkg, file, specifier, byName, packages);
      if (!crossing) continue;
      report(
        "public-entry-points",
        pkg,
        specifier,
        `${file}:${line} imports "${specifier}", which is not a public entry point of ${crossing}. Import only what its "exports" declares; if it lacks something you need, propose a public Extension Point.`,
      );
    }
  }
  return violations;
}

/** The package whose internals `specifier` reaches, or undefined when it stays on a public entry point. */
function crossedBoundary(
  root: string,
  pkg: WorkspacePackage,
  file: string,
  specifier: string,
  byName: Map<string, WorkspacePackage>,
  packages: WorkspacePackage[],
): string | undefined {
  if (specifier.startsWith(".") || isAbsolute(specifier)) {
    const target = resolve(root, file, "..", specifier);
    const owner = packages.find((other) => isWithin(resolve(root, other.path), target));
    return owner && owner !== pkg ? owner.manifest.name : undefined;
  }
  const match = /^((?:@[^/]+\/)?[^/]+)(\/.*)?$/.exec(specifier);
  const target = match?.[1] ? byName.get(match[1]) : undefined;
  if (!target || target === pkg) return undefined;
  return isExported(target.manifest.exports, `.${match?.[2] ?? ""}`)
    ? undefined
    : target.manifest.name;
}

function isWithin(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Whether `subpath` ("." or "./x") is a public entry point under a package.json "exports" field.
 * Without "exports", only the package root is public.
 */
function isExported(exports: unknown, subpath: string): boolean {
  const keys =
    exports && typeof exports === "object" && !Array.isArray(exports)
      ? Object.entries(exports).filter(([key]) => key.startsWith("."))
      : [];
  if (keys.length === 0) return subpath === ".";
  return keys.some(([key, target]) => {
    if (target === null) return false;
    const star = key.indexOf("*");
    if (star < 0) return key === subpath;
    const [prefix, suffix] = [key.slice(0, star), key.slice(star + 1)];
    return (
      subpath.length > key.length - 1 && subpath.startsWith(prefix) && subpath.endsWith(suffix)
    );
  });
}

const SOURCE_GLOB = new Bun.Glob("**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}");

interface SourceImport {
  /** Relative to the workspace root. */
  file: string;
  line: number;
  specifier: string;
}

/** Every module specifier a package's source files import or re-export, type-only ones included. */
function* importsOf(root: string, pkg: WorkspacePackage): Generator<SourceImport> {
  const dir = join(root, pkg.path);
  for (const path of SOURCE_GLOB.scanSync({ cwd: dir, onlyFiles: true })) {
    if (path.split("/").includes("node_modules")) continue;
    const file = join(pkg.path, path);
    const code = readFileSync(join(dir, path), "utf8");
    const loader = /\.[mc]?tsx?$/.test(path) ? (path.endsWith("x") ? "tsx" : "ts") : "jsx";
    // The transpiler drops type-only imports, so turn them into value imports first.
    // It also rejects a shebang line, such as a bin's.
    const valueOnly = code
      .replace(/^#!.*/, "")
      .replace(/\bimport\s+type\s+(?=[{*\w$])/g, "import ")
      // `export type` before a name is a type alias declaration, not a re-export, so it stays.
      .replace(/\bexport\s+type\s+(?=[{*])/g, "export ")
      .replace(/([{,]\s*)type\s+(?=[\w$])/g, "$1");
    const lines = code.split("\n");
    for (const { path: specifier } of new Bun.Transpiler({ loader }).scanImports(valueOnly)) {
      const index = lines.findIndex(
        (text) => text.includes(`"${specifier}"`) || text.includes(`'${specifier}'`),
      );
      yield { file, line: index + 1, specifier };
    }
  }
}

function isProductionField(field: string): boolean {
  return (PRODUCTION_DEPENDENCY_FIELDS as readonly string[]).includes(field);
}

function readWorkspace(root: string): WorkspacePackage[] {
  const rootManifest = readJson(join(root, "package.json"));
  return workspaceMembers(root, rootManifest.workspaces ?? []).map((path) => {
    const manifest: Manifest = readJson(join(root, path, "package.json"));
    const declared = manifest.onyx?.role;
    const role = ROLES.find((known) => known === declared);
    return { path, manifest, role };
  });
}

// biome-ignore lint/suspicious/noExplicitAny: manifests are untyped JSON
function readJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Roles whose packages reach an Application's production install. */
const PRODUCTION_ROLES: readonly PackageRole[] = ["core", "transport", "capability"];

/**
 * Packs every production package, installs each one alone into an empty Application (offline, from
 * the tarballs of its declared Onyx dependencies only) and imports each of its entry points.
 */
export function checkStandalone(root: string): BoundaryViolation[] {
  const packages = readWorkspace(root);
  const byName = new Map(packages.map((pkg) => [pkg.manifest.name, pkg]));
  const work = mkdtempSync(join(tmpdir(), "onyx-standalone-"));
  const env = { ...process.env, BUN_INSTALL_CACHE_DIR: join(work, "cache") };
  const tarballs = new Map<string, string>();
  const tarball = (pkg: WorkspacePackage): string => {
    let path = tarballs.get(pkg.manifest.name);
    if (!path) {
      path = pack(join(root, pkg.path), join(work, "tarballs"), env);
      tarballs.set(pkg.manifest.name, path);
    }
    return path;
  };
  const violations: BoundaryViolation[] = [];
  try {
    for (const pkg of packages) {
      if (!pkg.role || !PRODUCTION_ROLES.includes(pkg.role)) continue;
      const app = join(work, "applications", pkg.path);
      mkdirSync(app, { recursive: true });
      const closure = productionClosure(pkg, byName);
      const overrides = Object.fromEntries(
        closure.map((member) => [member.manifest.name, `file:${tarball(member)}`]),
      );
      writeFileSync(
        join(app, "package.json"),
        JSON.stringify({
          name: "standalone-application",
          private: true,
          type: "module",
          dependencies: { [pkg.manifest.name]: `file:${tarball(pkg)}` },
          overrides,
        }),
      );
      writeFileSync(join(app, "bunfig.toml"), '[install]\nauto = "disable"\nlinker = "isolated"\n');
      const entries = entryPoints(pkg.manifest);
      writeFileSync(join(app, "load.ts"), LOADER.replace("ENTRIES", JSON.stringify(entries)));

      const install = run([process.execPath, "install", "--production"], app, env);
      // The isolated linker's hidden fallback would let a package load what only its own
      // dependencies declare, so remove it: each package must see exactly what it declares.
      rmSync(join(app, "node_modules", ".bun", "node_modules"), { recursive: true, force: true });
      const loaded = install.success
        ? run([process.execPath, "--no-install", "load.ts"], app, env)
        : undefined;
      const failures: { specifier: string; message: string }[] = install.success
        ? JSON.parse(loaded?.stdout || "[]")
        : [{ specifier: pkg.manifest.name, message: install.stderr }];
      if (loaded && !loaded.success) {
        failures.push({ specifier: pkg.manifest.name, message: loaded.stderr });
      }
      for (const { specifier, message } of failures) {
        const missing = /Cannot find (?:module|package) ["']([^"']+)["']/.exec(message)?.[1];
        violations.push({
          rule: "independently-usable",
          package: pkg.manifest.name,
          offender: missing ?? specifier,
          message: `${pkg.manifest.name} (${pkg.path}) breaks independently-usable: installed with only its declared dependencies, "${specifier}" fails to load: ${message.trim().split("\n")[0]?.replace(/\.?$/, ".")} Declare every package it imports in dependencies or peerDependencies, and publish every file it loads.`,
        });
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return violations;
}

const LOADER = `const failures = [];
for (const specifier of ENTRIES) {
  try {
    await import(specifier);
  } catch (error) {
    failures.push({ specifier, message: String(error?.message ?? error) });
  }
}
console.log(JSON.stringify(failures));
`;

/** The importable specifiers of a package's "exports", leaving out subpath patterns and JSON files. */
function entryPoints(manifest: Manifest): string[] {
  const { exports } = manifest;
  const keys =
    exports && typeof exports === "object" && !Array.isArray(exports)
      ? Object.entries(exports)
          .filter(([key, target]) => key.startsWith(".") && target !== null)
          .map(([key]) => key)
      : [];
  const subpaths = keys.length > 0 ? keys : ["."];
  return subpaths
    .filter((key) => !key.includes("*") && !key.endsWith(".json"))
    .map((key) => manifest.name + key.slice(1));
}

/** The workspace packages an install of `pkg` brings in, `pkg` itself excluded. */
function productionClosure(
  pkg: WorkspacePackage,
  byName: Map<string, WorkspacePackage>,
): WorkspacePackage[] {
  const seen = new Set<WorkspacePackage>([pkg]);
  const queue = [pkg];
  for (let next = queue.shift(); next; next = queue.shift()) {
    for (const field of PRODUCTION_DEPENDENCY_FIELDS) {
      for (const name of Object.keys(next.manifest[field] ?? {})) {
        const dependency = byName.get(name);
        if (dependency && !seen.has(dependency)) {
          seen.add(dependency);
          queue.push(dependency);
        }
      }
    }
  }
  seen.delete(pkg);
  return [...seen];
}

function pack(dir: string, destination: string, env: Record<string, string | undefined>): string {
  mkdirSync(destination, { recursive: true });
  const before = new Set(readdirSync(destination));
  const result = run(
    [process.execPath, "pm", "pack", "--destination", destination, "--quiet"],
    dir,
    env,
  );
  const tarball = readdirSync(destination).find((f) => f.endsWith(".tgz") && !before.has(f));
  if (!result.success || !tarball)
    throw new Error(`bun pm pack failed in ${dir}: ${result.stderr}`);
  return join(destination, tarball);
}

function run(cmd: string[], cwd: string, env: Record<string, string | undefined>) {
  const result = Bun.spawnSync(cmd, { cwd, env, stdout: "pipe", stderr: "pipe" });
  return {
    success: result.success,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}
