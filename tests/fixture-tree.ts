import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeJson } from "./fixture-workspace.ts";

export interface FixturePackage {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

export type Linker = "hoisted" | "isolated";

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

export interface PackageSpec extends Omit<FixturePackage, "version"> {
  version?: string;
  onyx?: unknown;
  devDependencies?: Record<string, string>;
}

export interface TreeSpec {
  application: PackageSpec;
  installed: Record<string, PackageSpec>;
}

export function writeTree(dir: string, spec: TreeSpec): void {
  writeJson(join(dir, "package.json"), { private: true, type: "module", ...spec.application });
  for (const [path, manifest] of Object.entries(spec.installed)) {
    mkdirSync(join(dir, path), { recursive: true });
    writeJson(join(dir, path, "package.json"), { version: "1.0.0", ...manifest });
  }
}

export interface OnyxApplicationSpec {
  core: string;
  dependencies?: Record<string, string>;
  onyx?: unknown;
  installed?: Record<string, PackageSpec>;
}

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

export function addPackages(
  dir: string,
  dependencies: Record<string, string>,
  installed: Record<string, PackageSpec>,
): void {
  const manifestPath = join(dir, "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.dependencies = { ...manifest.dependencies, ...dependencies };
  writeJson(manifestPath, manifest);
  for (const [path, pkg] of Object.entries(installed)) {
    mkdirSync(join(dir, path), { recursive: true });
    writeJson(join(dir, path, "package.json"), { version: "1.0.0", ...pkg });
  }
}
