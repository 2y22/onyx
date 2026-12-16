import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import semver from "semver";
import { checkNotes } from "./release-notes.ts";

export interface Diagnostic {
  code: string;
  message: string;
  package?: string;
}

export interface Runtime {
  bunVersion: string;
}

export type Role = "core" | "compiler" | "cli";

interface Manifest {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

interface LockstepPackage {
  role: Role;
  path: string;
  manifest: Manifest;
}

export function checkWorkspace(root: string, runtime: Runtime): Diagnostic[] {
  const rootManifest = readJson(join(root, "package.json"));
  const lockstep: Record<Role, string> = rootManifest.onyx.lockstep;
  const packages: LockstepPackage[] = (Object.entries(lockstep) as [Role, string][]).map(
    ([role, path]) => ({ role, path, manifest: readJson(join(root, path, "package.json")) }),
  );
  const diagnostics: Diagnostic[] = [];

  const pinned = /^bun@(\d+\.\d+\.\d+)$/.exec(rootManifest.packageManager ?? "")?.[1];
  if (!pinned) {
    diagnostics.push({
      code: "unpinned-bun",
      message: `The root package.json must pin Bun exactly, as "packageManager": "bun@<x.y.z>"; found ${JSON.stringify(rootManifest.packageManager)}.`,
    });
  } else if (pinned !== runtime.bunVersion) {
    diagnostics.push({
      code: "bun-version-mismatch",
      message: `The workspace pins Bun ${pinned}, but this is Bun ${runtime.bunVersion}. Install Bun ${pinned} (see README.md).`,
    });
  }

  for (const role of ROLES) {
    if (!(role in lockstep)) {
      diagnostics.push({
        code: "missing-lockstep-package",
        message: `onyx.lockstep in the root package.json must name the ${role} package directory.`,
      });
    }
  }
  const declaredPaths = new Set(Object.values(lockstep).map((path) => normalize(path)));
  for (const path of workspaceMembers(root, rootManifest.workspaces ?? [])) {
    if (declaredPaths.has(path)) continue;
    const { name } = readJson(join(root, path, "package.json"));
    diagnostics.push({
      code: "undeclared-workspace-package",
      package: name,
      message: `${name} (${path}) is not Core, the compiler or the CLI. Capability packages belong to their own specifications; remove it or declare it deliberately.`,
    });
  }

  const core = packages.find((pkg) => pkg.role === "core");
  if (!core) return diagnostics;
  const shared = core.manifest.version;
  const lock = readLock(root);
  const names = new Set(packages.map((pkg) => pkg.manifest.name));
  const toolNames = new Set(
    packages.filter((pkg) => pkg.role !== "core").map((pkg) => pkg.manifest.name),
  );

  for (const pkg of packages) {
    if (pkg.manifest.version !== shared) {
      diagnostics.push({
        code: "version-drift",
        package: pkg.manifest.name,
        message: `${pkg.manifest.name} is at ${pkg.manifest.version}, but Core is at ${shared}; Core, compiler and CLI must share one exact version.`,
      });
    }
    for (const [kind, name, spec] of dependencyEntries(pkg.manifest)) {
      if (pkg.role === "core" && toolNames.has(name)) {
        diagnostics.push({
          code: "core-depends-on-tool",
          package: pkg.manifest.name,
          message: `Core must not depend on the compiler or the CLI, but ${pkg.manifest.name} ${kind} lists "${name}".`,
        });
        continue;
      }
      if (!names.has(name) || spec === shared) continue;
      diagnostics.push({
        code: "inexact-internal-dependency",
        package: pkg.manifest.name,
        message: `${pkg.manifest.name} ${kind} "${name}": "${spec}" must be the exact shared version "${shared}", never a range.`,
      });
    }
    if (lock && !lockMatches(lock.workspaces?.[normalize(pkg.path)], pkg.manifest, names)) {
      diagnostics.push({
        code: "stale-lockfile",
        package: pkg.manifest.name,
        message: `bun.lock records a different version or internal dependency for ${pkg.manifest.name} than its package.json. A frozen install does not notice this; run \`bun install\` and commit bun.lock.`,
      });
    }
  }
  return diagnostics;
}

// biome-ignore lint/suspicious/noExplicitAny: bun.lock is untyped JSONC
function readLock(root: string): any {
  const path = join(root, "bun.lock");
  return existsSync(path) ? Bun.JSONC.parse(readFileSync(path, "utf8")) : undefined;
}

/** Whether a bun.lock workspace entry records the manifest's version and internal dependency specs. */
function lockMatches(entry: Manifest | undefined, manifest: Manifest, names: Set<string>): boolean {
  if (!entry || entry.version !== manifest.version) return false;
  const internal = (m: Manifest) =>
    [...dependencyEntries(m)]
      .filter(([, name]) => names.has(name))
      .map((e) => e.join(" "))
      .sort()
      .join("\n");
  return internal(entry) === internal(manifest);
}

const ROLES: readonly Role[] = ["core", "compiler", "cli"];

/** Workspace member directories, relative to `root`, matched by the root `workspaces` globs. */
export function workspaceMembers(root: string, patterns: string[]): string[] {
  const members = new Set<string>();
  for (const pattern of patterns) {
    const glob = new Bun.Glob(`${normalize(pattern)}/package.json`);
    for (const match of glob.scanSync({ cwd: root, onlyFiles: true })) {
      members.add(normalize(match.slice(0, -"/package.json".length)));
    }
  }
  return [...members].sort();
}

function normalize(path: string): string {
  return path.replace(/^\.\//, "").replace(/\/+$/, "");
}

const DEPENDENCY_KINDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

function* dependencyEntries(manifest: Manifest): Generator<[string, string, string]> {
  for (const kind of DEPENDENCY_KINDS) {
    for (const [name, spec] of Object.entries(manifest[kind] ?? {})) yield [kind, name, spec];
  }
}

// biome-ignore lint/suspicious/noExplicitAny: manifests are untyped JSON
function readJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function bumpLockstep(
  root: string,
  bump: string,
  notes: Record<string, unknown> = {},
): string {
  const lockstep: Record<Role, string> = readJson(join(root, "package.json")).onyx.lockstep;
  const files = Object.values(lockstep).map((path) => join(root, path, "package.json"));
  const manifests: Manifest[] = files.map(readJson);
  const current = manifests[0]?.version;
  if (!current || manifests.some((m) => m.version !== current)) {
    throw new Error("Core, compiler and CLI are not at one shared version; fix the drift first.");
  }
  const next = isReleaseType(bump) ? semver.inc(current, bump) : semver.valid(bump);
  if (!next || !semver.gt(next, current)) {
    throw new Error(
      `"${bump}" is not major, minor, patch or an exact version newer than ${current}.`,
    );
  }

  const names = manifests.map((m) => m.name);
  if (!notes || typeof notes !== "object" || Array.isArray(notes))
    throw new Error("Expected release notes by package name.");
  for (const [name, changes] of Object.entries(notes)) {
    if (!names.includes(name)) throw new Error(`Unknown package ${name}`);
    checkNotes(name, changes);
  }
  for (const file of files) {
    let text = readFileSync(file, "utf8");
    for (const key of ["version", ...names]) {
      text = text.replaceAll(`"${key}": "${current}"`, `"${key}": "${next}"`);
    }
    const manifest = JSON.parse(text);
    manifest.onyx = { ...manifest.onyx, breakingChanges: notes[manifest.name] ?? [] };
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  const install = Bun.spawnSync([process.execPath, "install", "--lockfile-only"], {
    cwd: root,
    stdout: "ignore",
    stderr: "pipe",
  });
  if (!install.success) throw new Error(`bun install --lockfile-only failed: ${install.stderr}`);
  return next;
}

function isReleaseType(bump: string): bump is "major" | "minor" | "patch" {
  return bump === "major" || bump === "minor" || bump === "patch";
}
