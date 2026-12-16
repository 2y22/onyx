import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import {
  type FixtureRegistry,
  onyxRelease,
  registryEnv,
  startFixtureRegistry,
  toolchainReleases,
} from "./fixture-registry.ts";
import { makeTempDir, removeDir, writeJson } from "./fixture-workspace.ts";

let app: string;
let registry: FixtureRegistry;
const adapter = (version: string, range = ">=1.4.0 <2.0.0") =>
  onyxRelease("adapter", version, range);
async function run(...args: string[]) {
  const child = Bun.spawn([process.execPath, ...args], {
    cwd: app,
    env: { ...registryEnv(registry), BUN_INSTALL_CACHE_DIR: join(app, "cache") },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, out, err] = await Promise.all([
    child.exited,
    child.stdout.text(),
    child.stderr.text(),
  ]);
  return { code, out, err };
}
const upgrade = (...args: string[]) =>
  run("--no-install", join(import.meta.dir, "../packages/cli/src/bin.ts"), "upgrade", ...args);
const manifest = () => Bun.file(join(app, "package.json"));
const lock = () => Bun.file(join(app, "bun.lock"));
beforeEach(async () => {
  app = makeTempDir("onyx-upgrade-");
  registry = startFixtureRegistry([...toolchainReleases("1.5.0"), adapter("1.0.0")]);
  writeJson(join(app, "package.json"), {
    name: "app",
    dependencies: { "@onyx/core": "1.5.0", adapter: "1.0.0" },
    devDependencies: { "@onyx/compiler": "1.5.0", "@onyx/cli": "1.5.0" },
  });
  const installed = await run("install", "--ignore-scripts");
  expect(installed.code, installed.err).toBe(0);
});
afterEach(() => {
  registry.stop();
  removeDir(app);
});
async function preview() {
  const result = await upgrade("--json");
  expect(result.code, result.err + result.out).toBe(0);
  return JSON.parse(result.out).plans;
}
test("preview offers a compatible adapter alone without modifying the Application", async () => {
  registry.publish(adapter("1.1.0"));
  const before = await Promise.all([manifest().text(), lock().text()]);
  expect(await preview()).toMatchObject([
    {
      kind: "individual",
      evidence: "declared",
      changes: [{ package: "adapter", from: "1.0.0", to: "1.1.0" }],
    },
  ]);
  expect(await Promise.all([manifest().text(), lock().text()])).toEqual(before);
});
test("offers keeping the adapter or moving its major with the whole toolchain", async () => {
  registry.publish(...toolchainReleases("1.6.0"), adapter("2.0.0", "^1.6.0"));
  const plans = await preview();
  expect(plans).toContainEqual(expect.objectContaining({ kind: "keep", changes: [] }));
  expect(plans).toContainEqual(
    expect.objectContaining({
      kind: "coordinated",
      changes: [
        ...["@onyx/core", "@onyx/compiler", "@onyx/cli"].map((name) => ({
          package: name,
          from: "1.5.0",
          to: "1.6.0",
        })),
        { package: "adapter", from: "1.0.0", to: "2.0.0" },
      ],
    }),
  );
  expect(plans.some((p: { kind: string }) => p.kind === "individual")).toBe(false);
  expect((await upgrade()).out).toContain("Keep adapter 1.0.0");
});
function snapshot(core: string, version: string) {
  const tools = toolchainReleases(core);
  const compiler = tools.find((t) => t.name === "@onyx/compiler");
  if (!compiler) throw new Error("Missing fixture compiler");
  compiler.onyx = {
    snapshot: {
      core,
      cli: core,
      compiler: core,
      bun: Bun.version,
      packages: { adapter: version },
      run: "integration",
    },
  };
  return tools;
}
test("an exact Ecosystem Snapshot outranks a newer declared combination", async () => {
  registry.publish(...snapshot("1.6.0", "1.1.0"), adapter("1.1.0"), adapter("1.2.0"));
  const plans = await preview();
  expect(plans[0]).toMatchObject({
    evidence: "snapshot",
    changes: expect.arrayContaining([{ package: "adapter", from: "1.0.0", to: "1.1.0" }]),
  });
  expect(plans[1].evidence).toBe("declared");
  expect((await upgrade()).out).toContain("Ecosystem Snapshot");
});
function matrix(version: string, core = "1.5.0") {
  writeJson(join(app, "node_modules/@onyx/compiler/onyx-evidence.json"), {
    schema: "onyx.evidence",
    schemaVersion: 1,
    records: [
      {
        package: "adapter",
        version,
        core,
        cli: core,
        compiler: core,
        bun: Bun.version,
        run: "matrix",
        outcome: "passed",
        source: "onyx-verification",
      },
    ],
  });
}
test("Onyx Verification ranks between the Ecosystem Snapshot and declared ranges", async () => {
  registry.publish(...snapshot("1.6.0", "1.2.0"), adapter("1.1.0"), adapter("1.2.0"));
  matrix("1.2.0");
  const plans = await preview();
  expect(plans.map((p: { evidence: string }) => p.evidence).slice(0, 3)).toEqual([
    "snapshot",
    "matrix",
    "declared",
  ]);
  expect(plans[1].changes).toEqual([{ package: "adapter", from: "1.0.0", to: "1.2.0" }]);
});
test("a verified candidate requires the Application's own consent", async () => {
  const rc = "1.1.0-rc.1";
  registry.publish(adapter(rc), ...snapshot("1.6.0-rc.1", rc));
  matrix(rc);
  expect(await preview()).toEqual([]);
  writeJson(join(app, "package.json"), {
    ...(await manifest().json()),
    onyx: { prereleases: ["adapter"] },
  });
  expect(await preview()).toMatchObject([
    { kind: "individual", evidence: "matrix", changes: [{ to: rc }] },
  ]);
});
test("consent to @onyx/core alone offers Core toolchain candidates without other prereleases", async () => {
  registry.publish(adapter("1.1.0-rc.1"), ...snapshot("1.6.0-rc.1", "1.0.0"));
  writeJson(join(app, "package.json"), {
    ...(await manifest().json()),
    onyx: { prereleases: ["@onyx/core"] },
  });
  expect(await preview()).toMatchObject([
    {
      kind: "coordinated",
      evidence: "snapshot",
      changes: [
        { package: "@onyx/core", from: "1.5.0", to: "1.6.0-rc.1" },
        { package: "@onyx/compiler", from: "1.5.0", to: "1.6.0-rc.1" },
        { package: "@onyx/cli", from: "1.5.0", to: "1.6.0-rc.1" },
      ],
    },
  ]);
});
test("a new transitive prerelease also needs consent", async () => {
  registry.publish(
    { ...adapter("1.1.0"), dependencies: { helper: "1.0.0-rc.1" } },
    { name: "helper", version: "1.0.0-rc.1" },
  );
  expect(await preview()).toEqual([]);
});
test("shows every crossed release and transitive change in JSON and human previews", async () => {
  const first = { change: "Removed connect", migration: "Use open" };
  const second = { change: "Renamed pool", migration: "Use connections" };
  registry.publish(
    { ...adapter("2.0.0"), onyx: { breakingChanges: [first] } },
    { ...adapter("3.0.0"), onyx: { breakingChanges: [second] }, dependencies: { helper: "1.0.0" } },
    { name: "helper", version: "1.0.0" },
  );
  const plans = await preview();
  const latest = plans.find((p: { changes: { to: string }[] }) => p.changes[0]?.to === "3.0.0");
  expect(latest).toMatchObject({
    changes: [
      { package: "adapter", to: "3.0.0" },
      { package: "helper", to: "1.0.0" },
    ],
    breakingChanges: [
      { package: "adapter", version: "2.0.0", ...first },
      { package: "adapter", version: "3.0.0", ...second },
    ],
  });
  const { out } = await upgrade();
  for (const text of [
    "adapter 2.0.0",
    "adapter 3.0.0",
    first.change,
    first.migration,
    second.change,
    second.migration,
    "helper",
  ])
    expect(out).toContain(text);
});
test("apply installs the selected coordinated plan and reports validation", async () => {
  registry.publish(...snapshot("1.6.0", "2.0.0"), adapter("2.0.0", "^1.6.0"));
  const [plan] = await preview();
  const result = await upgrade("--apply", String(plan.id), "--json");
  expect(result.code, result.err + result.out).toBe(0);
  expect(JSON.parse(result.out)).toMatchObject({
    ok: true,
    applied: plan.id,
    compatibility: {
      relationships: [{ package: "adapter", version: "2.0.0", installed: "1.6.0" }],
    },
  });
  expect(await manifest().json()).toMatchObject({
    dependencies: { "@onyx/core": "1.6.0", adapter: "2.0.0" },
    devDependencies: { "@onyx/compiler": "1.6.0", "@onyx/cli": "1.6.0" },
  });
  expect(await lock().text()).toContain("adapter@2.0.0");
  expect((await Bun.file(join(app, "node_modules/adapter/package.json")).json()).version).toBe(
    "2.0.0",
  );
});
test("apply rechecks stable Core support and preserves the manifest, lock and install on failure", async () => {
  registry.publish(adapter("1.1.0"));
  const [plan] = await preview();
  const before = await Promise.all([manifest().text(), lock().text()]);
  registry.publish(adapter("1.0.1", "^1.0.0"));
  const result = await upgrade("--apply", plan.id, "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.out)).toMatchObject({
    ok: false,
    diagnostics: [{ code: "ONYX2017", cause: expect.stringContaining("1.0.1") }],
  });
  expect(await Promise.all([manifest().text(), lock().text()])).toEqual(before);
  expect((await Bun.file(join(app, "node_modules/adapter/package.json")).json()).version).toBe(
    "1.0.0",
  );
});
test("apply refuses a stale preview when the guidance changed", async () => {
  registry.publish(adapter("1.1.0"));
  const [plan] = await preview();
  registry.publish({
    ...adapter("1.1.0"),
    onyx: { breakingChanges: [{ change: "New limit", migration: "Adjust limit" }] },
  });
  const result = await upgrade("--apply", plan.id);
  expect(result.code).toBe(1);
  expect(result.err).toContain("preview");
  expect((await manifest().json()).dependencies.adapter).toBe("1.0.0");
});

test("a mismatched installed toolchain cannot silently downgrade a newer CLI", async () => {
  const file = join(app, "node_modules/@onyx/cli/package.json");
  await Bun.write(file, JSON.stringify({ ...(await Bun.file(file).json()), version: "1.9.0" }));
  registry.publish(...toolchainReleases("1.6.0"));
  const result = await upgrade("--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.out)).toMatchObject({
    plans: [],
    diagnostics: expect.arrayContaining([expect.objectContaining({ code: "ONYX2003" })]),
  });
});

test("an unavailable required dependency rules out only the affected candidate", async () => {
  registry.publish({ ...adapter("1.1.0"), dependencies: { missing: "1.0.0" } }, adapter("1.2.0"));
  const plans = await preview();
  expect(plans).toMatchObject([
    { kind: "individual", changes: [{ package: "adapter", to: "1.2.0" }] },
  ]);
});

test("coordinates every required move without upgrading unrelated packages", async () => {
  registry.publish(onyxRelease("store", "1.0.0", "1.x"), onyxRelease("other", "1.0.0", ">=1 <3"));
  const original = await manifest().json();
  writeJson(join(app, "package.json"), {
    ...original,
    dependencies: { ...original.dependencies, store: "1.0.0", other: "1.0.0" },
  });
  expect((await run("install", "--ignore-scripts")).code).toBe(0);
  registry.publish(
    ...toolchainReleases("2.0.0"),
    adapter("2.0.0", "2.x"),
    onyxRelease("store", "2.0.0", "2.x"),
    onyxRelease("other", "1.1.0", ">=1 <3"),
  );
  const plans = await preview();
  const coordinated = plans.filter((p: { kind: string }) => p.kind === "coordinated");
  expect(coordinated).toHaveLength(1);
  expect(coordinated[0].changes.map((c: { package: string }) => c.package)).toEqual([
    "@onyx/core",
    "@onyx/compiler",
    "@onyx/cli",
    "adapter",
    "store",
  ]);
});

test("a stable upgrade includes migration guidance from a crossed candidate without offering it", async () => {
  const note = { change: "Changed the default", migration: "Set the old value explicitly" };
  registry.publish(
    { ...adapter("2.0.0-rc.1"), onyx: { breakingChanges: [note] } },
    adapter("2.0.0"),
  );
  const plans = await preview();
  expect(plans).toMatchObject([
    { changes: [{ to: "2.0.0" }], breakingChanges: [{ version: "2.0.0-rc.1", ...note }] },
  ]);
});
