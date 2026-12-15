import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Role = "core" | "compiler" | "cli";

export interface MemberSpec {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

export interface WorkspaceSpec {
  packageManager?: string;
  members: Record<string, MemberSpec>;
  lockstep?: Record<string, string>;
}

/** A healthy three-package workspace at `version`, as the repository itself is laid out. */
export function lockstepSpec(version = "1.2.3"): WorkspaceSpec {
  return {
    packageManager: "bun@1.4.5",
    members: {
      "packages/core": { name: "@onyx/core", version },
      "packages/compiler": {
        name: "@onyx/compiler",
        version,
        dependencies: { "@onyx/core": version },
      },
      "packages/cli": {
        name: "@onyx/cli",
        version,
        dependencies: { "@onyx/core": version, "@onyx/compiler": version },
      },
    },
  };
}

export function makeTempDir(prefix = "onyx-"): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

export function writeWorkspace(dir: string, spec: WorkspaceSpec): void {
  const root = {
    name: "fixture-workspace",
    private: true,
    packageManager: spec.packageManager,
    workspaces: ["packages/*"],
    onyx: {
      lockstep: spec.lockstep ?? {
        core: "packages/core",
        compiler: "packages/compiler",
        cli: "packages/cli",
      },
    },
  };
  writeJson(join(dir, "package.json"), root);
  for (const [path, member] of Object.entries(spec.members)) {
    mkdirSync(join(dir, path), { recursive: true });
    writeJson(join(dir, path, "package.json"), member);
  }
}

/** Runs `bun install` so the fixture has a real `bun.lock`. Fixtures only link workspaces, so this stays offline. */
export function installWorkspace(dir: string): void {
  const result = Bun.spawnSync([process.execPath, "install"], { cwd: dir, stderr: "pipe" });
  if (!result.success) throw new Error(`bun install failed in ${dir}: ${result.stderr}`);
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
