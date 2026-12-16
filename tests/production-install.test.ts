import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { writeFixturePackage } from "./fixture-package.ts";
import { registryEnv, startFixtureRegistry, toolchainReleases } from "./fixture-registry.ts";
import { makeTempDir, removeDir, writeJson } from "./fixture-workspace.ts";

const repoRoot = join(import.meta.dir, "..");
const packageDirs = { core: "packages/core", compiler: "packages/compiler", cli: "packages/cli" };

let work: string;
let app: string;
let env: Record<string, string | undefined>;

function run(cmd: string[], cwd: string) {
  const result = Bun.spawnSync(cmd, { cwd, env, stdout: "pipe", stderr: "pipe" });
  if (!result.success) {
    throw new Error(`${cmd.join(" ")} failed in ${cwd}:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout.toString();
}

/** Packs a workspace package the way it would be published and returns the tarball path. */
function pack(dir: string, destination: string, flags: string[] = []): string {
  const before = new Set(readdirSync(destination));
  run(
    [process.execPath, "pm", "pack", "--destination", destination, "--quiet", ...flags],
    resolve(repoRoot, dir),
  );
  const tarball = readdirSync(destination).find((f) => f.endsWith(".tgz") && !before.has(f));
  if (!tarball) throw new Error(`bun pm pack wrote no tarball for ${dir}`);
  return join(destination, tarball);
}

/**
 * Packs every third-party package the three depend on, transitively, from the copy the
 * repository installed, and returns `file:` overrides for them.
 */
function packExternalDependencies(destination: string): Record<string, string> {
  const overrides: Record<string, string> = {};
  const pending = Object.values(packageDirs).map((dir) => resolve(repoRoot, dir));
  while (pending.length > 0) {
    const dir = pending.pop() as string;
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      if (name.startsWith("@onyx/") || name in overrides) continue;
      const installedDir = realpathSync(join(dir, "node_modules", name));
      // The installed copy is already built, as published; its own build scripts would need dev tools.
      overrides[name] = `file:${pack(installedDir, destination, ["--ignore-scripts"])}`;
      pending.push(installedDir);
    }
  }
  return overrides;
}

function installed(): string[] {
  const scope = join(app, "node_modules", "@onyx");
  return existsSync(scope) ? readdirSync(scope).sort() : [];
}

beforeAll(() => {
  work = makeTempDir("onyx-production-");
  env = { ...process.env, BUN_INSTALL_CACHE_DIR: join(work, "cache") };
  const tarballs = join(work, "tarballs");
  mkdirSync(tarballs);
  const core = `file:${pack(packageDirs.core, tarballs)}`;
  const compiler = `file:${pack(packageDirs.compiler, tarballs)}`;
  const cli = `file:${pack(packageDirs.cli, tarballs)}`;
  const external = packExternalDependencies(tarballs);

  // A fixture Application: Core at runtime, the compiler and CLI for development only.
  // The overrides point the tarballs' exact internal dependencies at the same tarballs, and
  // third-party dependencies at tarballs of their installed copies, so no registry is involved.
  app = join(work, "application");
  mkdirSync(app);
  writeJson(join(app, "package.json"), {
    name: "fixture-application",
    private: true,
    type: "module",
    dependencies: { "@onyx/core": core },
    devDependencies: { "@onyx/compiler": compiler, "@onyx/cli": cli },
    overrides: { ...external, "@onyx/core": core, "@onyx/compiler": compiler },
  });
  writeFileSync(
    join(app, "main.ts"),
    'import { version } from "@onyx/core";\nconsole.log("core", version);\n',
  );
  writeFileSync(
    join(app, "diagnose.ts"),
    [
      'import { diagnosticReport, renderDiagnostics } from "@onyx/core";',
      'const d = { code: "ONYX9999", severity: "error", title: "t", cause: "c", fix: "f" } as const;',
      "console.log(renderDiagnostics([d]));",
      'console.log(JSON.stringify(diagnosticReport("check", [d])));',
      "",
    ].join("\n"),
  );
  run([process.execPath, "install"], app);
}, 60_000);

afterAll(() => removeDir(work));

describe("a fixture Application", () => {
  test("gets Core, the compiler and the CLI from a full install", () => {
    expect(installed()).toEqual(["cli", "compiler", "core"]);
    expect(existsSync(join(app, "node_modules", ".bin", "onyx"))).toBe(true);
  });

  test("the packed CLI runs conformance with only published package contents", async () => {
    const registry = startFixtureRegistry(toolchainReleases("1.4.0"));
    try {
      const cwd = writeFixturePackage(work, "@acme/jobs", "1.x");
      const child = Bun.spawn(
        [process.execPath, "--no-install", join(app, "node_modules/.bin/onyx"), "conformance"],
        { cwd, env: { ...env, ...registryEnv(registry) }, stdout: "pipe", stderr: "pipe" },
      );
      const [exit, out, err] = await Promise.all([
        child.exited,
        child.stdout.text(),
        child.stderr.text(),
      ]);
      expect(exit, err).toBe(0);
      expect(out).toContain("1.4.0");
      expect(out).toContain("passed");
      expect(await Bun.file(join(cwd, "onyx-evidence.json")).exists()).toBe(true);
    } finally {
      registry.stop();
    }
  });

  test("gets neither the compiler nor the CLI from a production-only install, and still imports Core", async () => {
    rmSync(join(app, "node_modules"), { recursive: true, force: true });
    run([process.execPath, "install", "--production"], app);

    expect(installed()).toEqual(["core"]);
    expect(existsSync(join(app, "node_modules", ".bin", "onyx"))).toBe(false);
    const { version } = await Bun.file(join(repoRoot, packageDirs.core, "package.json")).json();
    expect(run([process.execPath, "--no-install", "main.ts"], app)).toBe(`core ${version}\n`);
  }, 30_000);

  test("reports framework diagnostics from Core alone, with no observability package installed", () => {
    // Runs after the production-only install above, so Core is the only package in node_modules.
    const packages = readdirSync(join(app, "node_modules")).filter((f) => !f.startsWith("."));
    expect(packages).toEqual(["@onyx"]);
    expect(installed()).toEqual(["core"]);
    const output = run([process.execPath, "--no-install", "diagnose.ts"], app);
    expect(output).toContain("error ONYX9999 · t\n  cause: c\n  fix: f\n");
    expect(output).toContain('"schema":"onyx.diagnostics","schemaVersion":1');
  });
});
