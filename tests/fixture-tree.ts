import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeJson } from "./fixture-workspace.ts";

/** A package of a fixture dependency tree, written as its package.json. */
export interface FixturePackage {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

export type Linker = "hoisted" | "isolated";

/**
 * Packs `pkg` into its own directory under `store` and returns a `file:` spec for the tarball.
 * `label` keeps two packs of the same name and version apart, which Bun installs as two copies.
 */
export function pack(store: string, pkg: FixturePackage, label = `${pkg.name}@${pkg.version}`) {
  const source = join(store, "src", label.replaceAll("/", "+"));
  const out = join(store, "tgz", label.replaceAll("/", "+"));
  mkdirSync(source, { recursive: true });
  mkdirSync(out, { recursive: true });
  writeJson(join(source, "package.json"), pkg);
  const result = Bun.spawnSync(
    [process.execPath, "pm", "pack", "--destination", out, "--quiet", "--ignore-scripts"],
    { cwd: source, stdout: "pipe", stderr: "pipe", env: offlineEnv() },
  );
  if (!result.success) throw new Error(`bun pm pack failed for ${label}: ${result.stderr}`);
  return `file:${join(out, result.stdout.toString().trim().split("/").pop() ?? "")}`;
}

/**
 * Writes the Application's manifest and installs it with `linker`. Every package comes from a
 * local tarball, and the registry points at a closed port, so the install never goes online.
 */
export function installApplication(
  dir: string,
  dependencies: Record<string, string>,
  linker: Linker,
): void {
  writeJson(join(dir, "package.json"), {
    name: "fixture-application",
    private: true,
    dependencies,
  });
  writeFileSync(join(dir, "bunfig.toml"), `[install]\nauto = "disable"\nlinker = "${linker}"\n`);
  const result = Bun.spawnSync([process.execPath, "install", "--ignore-scripts"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
    env: offlineEnv(),
  });
  if (!result.success) throw new Error(`bun install failed in ${dir}: ${result.stderr}`);
}

function offlineEnv() {
  return {
    ...process.env,
    BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
    NPM_CONFIG_REGISTRY: "http://127.0.0.1:9/",
  };
}
