import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
function pack(dir: string, destination: string): string {
  const before = new Set(readdirSync(destination));
  run(
    [process.execPath, "pm", "pack", "--destination", destination, "--quiet"],
    join(repoRoot, dir),
  );
  const tarball = readdirSync(destination).find((f) => f.endsWith(".tgz") && !before.has(f));
  if (!tarball) throw new Error(`bun pm pack wrote no tarball for ${dir}`);
  return join(destination, tarball);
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

  // A fixture Application: Core at runtime, the compiler and CLI for development only.
  // The overrides point the tarballs' exact internal dependencies at the same tarballs, so no registry is involved.
  app = join(work, "application");
  mkdirSync(app);
  writeJson(join(app, "package.json"), {
    name: "fixture-application",
    private: true,
    type: "module",
    dependencies: { "@onyx/core": core },
    devDependencies: { "@onyx/compiler": compiler, "@onyx/cli": cli },
    overrides: { "@onyx/core": core, "@onyx/compiler": compiler },
  });
  writeFileSync(
    join(app, "main.ts"),
    'import { version } from "@onyx/core";\nconsole.log("core", version);\n',
  );
  run([process.execPath, "install"], app);
}, 60_000);

afterAll(() => removeDir(work));

describe("a fixture Application", () => {
  test("gets Core, the compiler and the CLI from a full install", () => {
    expect(installed()).toEqual(["cli", "compiler", "core"]);
    expect(existsSync(join(app, "node_modules", ".bin", "onyx"))).toBe(true);
  });

  test("gets neither the compiler nor the CLI from a production-only install, and still imports Core", async () => {
    rmSync(join(app, "node_modules"), { recursive: true, force: true });
    run([process.execPath, "install", "--production"], app);

    expect(installed()).toEqual(["core"]);
    expect(existsSync(join(app, "node_modules", ".bin", "onyx"))).toBe(false);
    const { version } = await Bun.file(join(repoRoot, packageDirs.core, "package.json")).json();
    expect(run([process.execPath, "--no-install", "main.ts"], app)).toBe(`core ${version}\n`);
  }, 30_000);
});
