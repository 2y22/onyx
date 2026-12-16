import { afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { checkWithChoices, registryReleases } from "../packages/compiler/src/index.ts";
import { repoPackage } from "./fixture-application.ts";
import { writeFixturePackage } from "./fixture-package.ts";
import {
  type FixtureRegistry,
  onyxRelease,
  registryEnv,
  startFixtureRegistry,
  toolchainReleases,
} from "./fixture-registry.ts";
import { writeOnyxApplication } from "./fixture-tree.ts";
import { makeTempDir, removeDir, writeJson } from "./fixture-workspace.ts";

const name = "@acme/jobs";
let registry: FixtureRegistry;
let work: string;
let dir: string;
beforeEach(() => {
  work = makeTempDir();
  registry = startFixtureRegistry(
    toolchainReleases("1.4.0", "1.6.0", "1.9.0", "2.0.0", "2.3.0", "2.4.0-rc.1"),
  );
  dir = writeFixturePackage(work, name, ">=1.4.0 <3");
});
afterEach(() => {
  registry.stop();
  removeDir(work);
});

async function cli(cwd: string, ...args: string[]) {
  const child = Bun.spawn(
    [process.execPath, "--no-install", join(repoPackage("cli"), "src/bin.ts"), ...args, "--json"],
    {
      cwd,
      env: { ...registryEnv(registry), BUN_INSTALL_CACHE_DIR: join(work, "cache") },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [out, err, exit] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  if (!out) throw new Error(err);
  return { exit, report: JSON.parse(out) };
}
const suite = (...args: string[]) => cli(dir, "conformance", "--run", "ci-7", ...args);
const evidence = () => Bun.file(join(dir, "onyx-evidence.json"));

test("the stable matrix records Author-reported Results in the package", async () => {
  expect((await suite()).exit).toBe(0);
  expect(await evidence().json()).toEqual({
    schema: "onyx.evidence",
    schemaVersion: 1,
    records: ["1.4.0", "1.9.0", "2.3.0"].map((core) => ({
      package: name,
      version: "1.2.0",
      core,
      compiler: core,
      cli: core,
      bun: Bun.version,
      outcome: "passed",
      source: "author-reported",
      run: "ci-7",
    })),
  });
});

async function application(core = "1.0.0") {
  const app = join(work, "app");
  mkdirSync(app);
  const manifest = await Bun.file(join(dir, "package.json")).json();
  writeOnyxApplication(app, {
    core,
    dependencies: { [name]: manifest.version },
    installed: { [`node_modules/${name}`]: manifest },
  });
  return () =>
    checkWithChoices(app, {
      cli: { version: core, manifestPath: join(app, "node_modules/@onyx/cli/package.json") },
      releases: registryReleases({ default: { url: registry.url } }),
    });
}

test.each([
  { dependencies: { "@onyx/core": "1.4.0" } },
  { peerDependencies: { "@onyx/core": ">=1.4.0" } },
])("invalid Core declarations give the onyx check diagnostic for %j", async (fields) => {
  writeJson(join(dir, "package.json"), { name, version: "1.2.0", ...fields });
  const check = await (await application())();
  const result = await suite();
  expect(result.exit).toBe(1);
  const [problem] = check.diagnostics;
  if (!problem) throw new Error("Expected a declaration diagnostic");
  expect(result.report.diagnostics).toMatchObject([
    {
      code: problem.code,
      title: problem.title,
      cause: problem.cause,
      fix: problem.fix,
      declaration: problem.declaration,
      location: { file: "package.json" },
    },
  ]);
  expect(registry.requests.filter((r) => r.path.endsWith(".tgz"))).toHaveLength(0);
});

test("a stable minor narrowing the previous Core Range fails before installation", async () => {
  registry.publish(onyxRelease(name, "1.1.0", ">=1.0.0 <3"));
  const result = await suite();
  expect(result.exit).toBe(1);
  expect(result.report.diagnostics).toMatchObject([
    { code: "ONYX2017", cause: expect.stringContaining("1.1.0") },
  ]);
  expect(await evidence().exists()).toBe(false);
  expect(registry.requests.some((r) => r.path.endsWith(".tgz"))).toBe(false);
});

test("an installed optional peer outside its range blocks tests and evidence", async () => {
  registry.publish(onyxRelease("@acme/sql", "2.0.0", ">=1 <3"));
  const file = join(dir, "package.json");
  const manifest = await Bun.file(file).json();
  writeJson(file, {
    ...manifest,
    peerDependencies: { ...manifest.peerDependencies, "@acme/sql": "1.x" },
    peerDependenciesMeta: { "@acme/sql": { optional: true } },
    devDependencies: { "@acme/sql": "2.0.0" },
  });
  const result = await suite();
  expect(result.exit).toBe(1);
  expect(result.report.diagnostics[0]).toMatchObject({
    code: "ONYX2014",
    declaration: '"@acme/sql": "1.x"',
    path: [name, "@acme/sql"],
  });
  expect(await evidence().exists()).toBe(false);
});

test("a missing required dependency fails at the authored location while an absent optional peer is allowed", async () => {
  const file = join(dir, "package.json");
  const manifest = await Bun.file(file).json();
  const peerDependencies = { ...manifest.peerDependencies, "@acme/sql": "1.x" };
  await Bun.write(file, JSON.stringify({ ...manifest, peerDependencies }));
  const result = await suite();
  expect(result.exit).toBe(1);
  expect(result.report.diagnostics[0]).toMatchObject({
    code: "ONYX2013",
    declaration: '"@acme/sql":"1.x"',
    location: { file: "package.json", line: 1 },
  });
  writeJson(file, {
    ...manifest,
    peerDependencies,
    peerDependenciesMeta: { "@acme/sql": { optional: true } },
  });
  expect((await suite()).exit).toBe(0);
});

test("requested candidate failures are recorded alongside stable runs without blocking", async () => {
  writeFixturePackage(work, name, ">=1.4.0 <3", ["2.4.0-rc.1"]);
  const result = await suite("--candidates");
  expect(result.exit).toBe(0);
  expect((await evidence().json()).records.at(-1)).toMatchObject({
    source: "author-reported",
    outcome: "failed",
    core: "2.4.0-rc.1",
  });
});

test("an Application cites only Author-reported Results for a tested combination", async () => {
  expect((await suite()).exit).toBe(0);
  const check = await application("1.4.0");
  copyFileSync(
    join(dir, "onyx-evidence.json"),
    join(work, "app", "node_modules", name, "onyx-evidence.json"),
  );
  expect((await check()).compatibility?.relationships).toMatchObject([
    {
      package: name,
      dependency: "@onyx/core",
      verdict: "tested",
      evidence: [{ source: "author-reported", run: "ci-7" }],
    },
  ]);
});

test("a mandatory test failure blocks release and still records the run", async () => {
  writeFixturePackage(work, name, ">=1.4.0 <3", ["1.4.0"]);
  const result = await suite();
  expect(result.exit).toBe(1);
  expect(result.report.diagnostics).toMatchObject([
    { severity: "error", cause: expect.stringContaining("1.4.0") },
  ]);
  expect((await evidence().json()).records[0]).toMatchObject({ core: "1.4.0", outcome: "failed" });
});

test("unavailable release history fails closed with a diagnostic", async () => {
  registry.failWith(503);
  const result = await suite();
  expect(result.exit).toBe(1);
  expect(result.report.diagnostics).toMatchObject([
    { severity: "error", cause: expect.stringContaining("503") },
  ]);
  expect(await evidence().exists()).toBe(false);
});

test("a release without a version cannot write evidence", async () => {
  const file = join(dir, "package.json");
  const manifest = await Bun.file(file).json();
  delete manifest.version;
  writeJson(file, manifest);
  expect((await suite()).exit).toBe(1);
  expect(await evidence().exists()).toBe(false);
});

test("an unknown conformance option is a usage error", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-install",
      join(repoPackage("cli"), "src/bin.ts"),
      "conformance",
      "--typo",
    ],
    { cwd: dir, env: registryEnv(registry), stderr: "pipe" },
  );
  expect(await child.exited).toBe(2);
  expect(await child.stderr.text()).toContain("--typo");
});

test("a package cannot consent to a dependency prerelease on an Application's behalf", async () => {
  registry.publish(onyxRelease("@acme/sql", "1.0.0-rc.1", "1.x"));
  const file = join(dir, "package.json");
  const manifest = await Bun.file(file).json();
  writeJson(file, {
    ...manifest,
    onyx: { prereleases: ["@acme/sql"] },
    dependencies: { "@acme/sql": "1.0.0-rc.1" },
  });
  const result = await suite();
  expect(result.exit).toBe(1);
  expect(result.report.diagnostics[0].code).toBe("ONYX2014");
});
