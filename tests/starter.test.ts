import { afterEach, beforeEach, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { repoPackage } from "./fixture-application.ts";
import { registryEnv, startFixtureRegistry } from "./fixture-registry.ts";
import { makeTempDir, removeDir, writeJson } from "./fixture-workspace.ts";

let root: string;
let registry: ReturnType<typeof startFixtureRegistry>;
let env: Record<string, string>;
const current = {
  core: "1.5.0",
  compiler: "1.5.0",
  cli: "1.5.0",
  bun: Bun.version,
  packages: {},
  run: "integration-5",
};

async function run(cwd: string, ...args: string[]) {
  const proc = Bun.spawn([process.execPath, ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
  const [status, stdout, stderr] = await Promise.all([
    proc.exited,
    proc.stdout.text(),
    proc.stderr.text(),
  ]);
  return { status, stdout, stderr };
}
async function bun(cwd: string, ...args: string[]) {
  const { status, stdout, stderr } = await run(cwd, ...args);
  if (status) throw new Error(`${args.join(" ")} failed: ${stdout}\n${stderr}`);
  return { stdout, stderr };
}

async function publish(dir: string) {
  const manifest = await Bun.file(join(dir, "package.json")).json();
  const file = join(root, "release.tgz");
  await bun(dir, "pm", "pack", "--ignore-scripts", "--filename", file);
  registry.publishTarball(manifest, await Bun.file(file).bytes());
}

beforeEach(async () => {
  root = makeTempDir("onyx-starter-");
  registry = startFixtureRegistry();
  env = {
    ...registryEnv(registry),
    HOME: root,
    XDG_CONFIG_HOME: root,
    BUN_INSTALL_CACHE_DIR: join(root, "cache"),
  };
  for (const tool of ["core", "compiler", "cli"] as const) {
    const source = repoPackage(tool);
    const dir = join(root, tool);
    cpSync(join(source, "src"), join(dir, "src"), { recursive: true });
    const manifest = await Bun.file(join(source, "package.json")).json();
    manifest.version = current.core;
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      if (name.startsWith("@onyx/")) manifest.dependencies[name] = current.core;
      else await publish(realpathSync(join(source, "node_modules", name)));
    }
    if (tool === "compiler") {
      manifest.onyx.snapshot = current;
      writeJson(join(dir, "onyx-evidence.json"), {
        schema: "onyx.evidence",
        schemaVersion: 1,
        records: [],
        snapshot: current,
      });
    }
    writeJson(join(dir, "package.json"), manifest);
    await publish(dir);
  }
  mkdirSync(join(root, "host"));
  writeJson(join(root, "host", "package.json"), {
    private: true,
    dependencies: { "@onyx/cli": current.cli },
  });
  await bun(join(root, "host"), "install");
}, 30000);

afterEach(() => {
  registry.stop();
  removeDir(root);
});

const starter = (...args: string[]) =>
  bun(root, "--no-install", "host/node_modules/.bin/onyx", "new", ...args);

test("the current starter pins its tested snapshot, passes onyx check and runs with only Core in production", async () => {
  await starter("service");
  const app = join(root, "service");
  const manifest = await Bun.file(join(app, "package.json")).json();
  expect(manifest.dependencies).toEqual({ "@onyx/core": "1.5.0" });
  expect(manifest.devDependencies).toEqual({ "@onyx/compiler": "1.5.0", "@onyx/cli": "1.5.0" });
  expect(manifest.packageManager).toBe(`bun@${Bun.version}`);
  await bun(app, "install");
  const { stdout } = await bun(app, "--no-install", "node_modules/.bin/onyx", "check", "--json");
  expect(JSON.parse(stdout)).toMatchObject({
    ok: true,
    compatibility: { snapshot: { testedTogether: true } },
  });
  rmSync(join(app, "node_modules"), { recursive: true });
  await bun(app, "install", "--production");
  expect(readdirSync(join(app, "node_modules/@onyx"))).toEqual(["core"]);
  expect((await bun(app, "--no-install", "main.ts")).stdout).toContain("1.5.0");
}, 30000);

function release(version: string, bun = Bun.version, packages: Record<string, string> = {}) {
  registry.publish({
    name: "@onyx/compiler",
    version,
    onyx: {
      snapshot: {
        core: version,
        compiler: version,
        cli: version,
        bun,
        packages,
        run: `tested-${version}`,
      },
    },
  });
}

test("selecting an older release twice reproduces its own exact pins", async () => {
  release("1.2.0", "1.3.0");
  for (const dir of ["old-a", "old-b"]) {
    await starter(dir, "--release", "1.2.0");
    const manifest = await Bun.file(join(root, dir, "package.json")).json();
    expect(manifest.packageManager).toBe("bun@1.3.0");
    expect(manifest.dependencies).toEqual({ "@onyx/core": "1.2.0" });
    expect(manifest.devDependencies).toEqual({ "@onyx/compiler": "1.2.0", "@onyx/cli": "1.2.0" });
  }
});

const attempt = (...args: string[]) =>
  run(root, "--no-install", "host/node_modules/.bin/onyx", "new", ...args);

test("a stale starter offers the newest tested release before creating anything", async () => {
  release("1.6.0");
  release("1.10.0");
  registry.publish({ name: "@onyx/compiler", version: "2.0.0" });
  const result = await attempt("stale");
  expect(existsSync(join(root, "stale"))).toBe(false);
  expect(result.stderr).toContain("--release 1.10.0");
  expect(result.stderr).toContain("--release 1.5.0");
  await starter("stale", "--release", "1.10.0");
  expect((await Bun.file(join(root, "stale/package.json")).json()).dependencies).toEqual({
    "@onyx/core": "1.10.0",
  });
});

test("an unreachable registry warns and uses the starter's installed snapshot", async () => {
  registry.failWith(503);
  const { stderr } = await starter("offline");
  expect(stderr).toContain("Could not check");
  const manifest = await Bun.file(join(root, "offline/package.json")).json();
  expect(manifest.dependencies).toEqual({ "@onyx/core": "1.5.0" });
  expect(manifest.devDependencies).toEqual({ "@onyx/compiler": "1.5.0", "@onyx/cli": "1.5.0" });
});

test("only explicit Core consent offers a candidate and records consent in the Application", async () => {
  release("2.0.0-rc.1");
  const stable = await starter("stable");
  expect(stable.stderr).not.toContain("2.0.0-rc.1");
  expect((await Bun.file(join(root, "stable/package.json")).json()).onyx).toBeUndefined();
  const refused = await attempt("refused", "--release", "2.0.0-rc.1");
  expect(refused.status).toBe(1);
  expect(existsSync(join(root, "refused"))).toBe(false);
  const offer = await attempt("candidate", "--prerelease", "@onyx/core");
  expect(offer.stderr).toContain("--release 2.0.0-rc.1");
  await starter("candidate", "--release", "2.0.0-rc.1", "--prerelease", "@onyx/core");
  expect(await Bun.file(join(root, "candidate/package.json")).json()).toMatchObject({
    onyx: { prereleases: ["@onyx/core"] },
    dependencies: { "@onyx/core": "2.0.0-rc.1" },
  });
});

test("an unavailable explicit release never silently substitutes the installed version", async () => {
  registry.failWith(503);
  const result = await attempt("unavailable", "--release", "1.2.0", "--json");
  expect(result.status).toBe(1);
  expect(existsSync(join(root, "unavailable"))).toBe(false);
  expect(JSON.parse(result.stdout)).toMatchObject({
    command: "new",
    ok: false,
    diagnostics: expect.arrayContaining([expect.objectContaining({ severity: "error" })]),
  });
});

test("a stable release cannot offer another package's prerelease without named consent", async () => {
  release("1.7.0", Bun.version, { "@onyx/jobs": "1.0.0-rc.1" });
  const stable = await starter("core-only", "--prerelease", "@onyx/core");
  expect(stable.stderr).not.toContain("1.7.0");
  await starter("jobs", "--release", "1.7.0", "--prerelease", "@onyx/jobs");
  expect(await Bun.file(join(root, "jobs/package.json")).json()).toMatchObject({
    onyx: { prereleases: ["@onyx/jobs"] },
    dependencies: { "@onyx/core": "1.7.0", "@onyx/jobs": "1.0.0-rc.1" },
  });
});

test("the starter leaves an existing destination intact and reports the problem", async () => {
  mkdirSync(join(root, "occupied"));
  writeJson(join(root, "occupied/package.json"), { name: "untouched" });
  const result = await attempt("occupied", "--json");
  expect(result.status).toBe(1);
  expect(await Bun.file(join(root, "occupied/package.json")).json()).toEqual({ name: "untouched" });
  expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, command: "new" });
});

test("a registry without compiler metadata cannot establish freshness", async () => {
  registry.failWith(404);
  const result = await starter("no-metadata", "--json");
  expect(JSON.parse(result.stdout)).toMatchObject({
    ok: true,
    diagnostics: [{ severity: "warning" }],
  });
  expect((await Bun.file(join(root, "no-metadata/package.json")).json()).dependencies).toEqual({
    "@onyx/core": "1.5.0",
  });
});

test("invalid starter options print usage without creating a project", async () => {
  for (const options of [["--release"], ["extra"], ["--unknown"]]) {
    const result = await attempt("invalid", ...options);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("onyx new");
    expect(existsSync(join(root, "invalid"))).toBe(false);
  }
});

test("a stale starter only offers to keep its own snapshot when consent covers it", async () => {
  release("1.5.0", Bun.version, { "@onyx/jobs": "1.0.0-rc.1" });
  release("1.6.0");
  const result = await attempt("choose");
  expect(result.stderr).toContain("--release 1.6.0");
  expect(result.stderr).not.toContain("--release 1.5.0");
});

test("build metadata containing a hyphen is not treated as a prerelease", async () => {
  release("1.6.0", Bun.version, { "@onyx/jobs": "1.0.0+build-1" });
  const stale = await attempt("with-build-meta");
  expect(stale.stderr).toContain("--release 1.6.0");
  await starter("with-build-meta", "--release", "1.6.0");
  expect(await Bun.file(join(root, "with-build-meta/package.json")).json()).toMatchObject({
    dependencies: { "@onyx/core": "1.6.0", "@onyx/jobs": "1.0.0+build-1" },
  });
});
