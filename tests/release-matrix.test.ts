import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  checkApplication,
  checkWithChoices,
  EVIDENCE_FILE,
  type MatrixOptions,
  recordEvidence,
  registryReleases,
  selectCombinations,
  testCoreCandidate,
  testRelease,
} from "../packages/compiler/src/index.ts";
import { writeFixturePackage } from "./fixture-package.ts";
import {
  type FixtureRegistry,
  onyxRelease,
  registryEnv,
  startFixtureRegistry,
  toolchainReleases,
} from "./fixture-registry.ts";
import { onyxPackage, writeOnyxApplication } from "./fixture-tree.ts";
import { makeTempDir, removeDir, writeJson } from "./fixture-workspace.ts";

let registry: FixtureRegistry;
let work: string;
beforeEach(() => {
  registry = startFixtureRegistry();
  work = makeTempDir("onyx-matrix-");
});
afterEach(() => {
  registry.stop();
  removeDir(work);
});

const releases = () => registryReleases({ default: { url: registry.url } });

const RUN = "https://ci.example/onyx/actions/runs/7";

function matrixOptions(): MatrixOptions {
  return {
    releases: releases(),
    env: { ...registryEnv(registry), BUN_INSTALL_CACHE_DIR: join(work, ".cache") },
    run: RUN,
    source: "onyx-verification",
  };
}

const fixturePackage = (name: string, coreRange: string, failsOn: string[] = []) =>
  writeFixturePackage(work, name, coreRange, failsOn);

const MATRIX_CORES = ["1.3.0", "1.4.0", "1.9.2", "2.0.0", "2.3.0", "2.4.0-rc.1", "3.0.0"];

describe("release matrix selection", () => {
  test("a package supporting >=1.4.0 <3.0.0 is tested against Core 1.4.0, the latest 1.x, the latest 2.x and the current candidates, each with the matching compiler and CLI", async () => {
    registry.publish(
      ...toolchainReleases(
        "1.3.0",
        "1.4.0",
        "1.5.0-rc.1",
        "1.5.0",
        "1.9.2",
        "2.0.0",
        "2.3.0",
        "2.4.0-rc.0",
        "2.4.0-rc.1",
        "3.0.0",
        "3.1.0-rc.1",
      ),
    );
    expect(await selectCombinations(">=1.4.0 <3.0.0", releases())).toEqual([
      { core: "1.4.0", compiler: "1.4.0", cli: "1.4.0", roles: ["minimum"], mandatory: true },
      {
        core: "1.9.2",
        compiler: "1.9.2",
        cli: "1.9.2",
        roles: ["latest stable 1.x"],
        mandatory: true,
      },
      {
        core: "2.3.0",
        compiler: "2.3.0",
        cli: "2.3.0",
        roles: ["latest stable 2.x"],
        mandatory: true,
      },
      {
        core: "2.4.0-rc.1",
        compiler: "2.4.0-rc.1",
        cli: "2.4.0-rc.1",
        roles: ["candidate"],
        mandatory: false,
      },
    ]);
  });

  test("a Core that is both the minimum and the latest of its major is one combination with both roles", async () => {
    registry.publish(...toolchainReleases("1.4.0", "2.0.0"));
    expect(await selectCombinations("^1.4.0", releases())).toEqual([
      {
        core: "1.4.0",
        compiler: "1.4.0",
        cli: "1.4.0",
        roles: ["minimum", "latest stable 1.x"],
        mandatory: true,
      },
    ]);
  });
});

describe("releasing a package", () => {
  test("a failure against a mandatory combination blocks the release and names the combination", async () => {
    registry.publish(...toolchainReleases(...MATRIX_CORES));
    const dir = fixturePackage("@acme/widget", ">=1.4.0 <3.0.0", ["2.3.0"]);
    const result = await testRelease(dir, matrixOptions());
    expect(result.combinations.map((c) => [c.core, c.status])).toEqual([
      ["1.4.0", "passed"],
      ["1.9.2", "passed"],
      ["2.3.0", "failed"],
      ["2.4.0-rc.1", "passed"],
    ]);
    expect(result.blocked).toEqual([
      `@acme/widget 1.2.0 failed against Core 2.3.0, compiler 2.3.0, CLI 2.3.0 on Bun ${Bun.version} (latest stable 2.x)`,
    ]);
  }, 60_000);

  test("a failure against a Core candidate alone does not block the release", async () => {
    registry.publish(...toolchainReleases(...MATRIX_CORES));
    const dir = fixturePackage("@acme/widget", ">=1.4.0 <3.0.0", ["2.4.0-rc.1"]);
    const result = await testRelease(dir, matrixOptions());
    expect(result.combinations.find((c) => c.core === "2.4.0-rc.1")?.status).toBe("failed");
    expect(result.blocked).toEqual([]);
  }, 60_000);

  test("every recorded entry names the run that produced it, and a combination that didn't run has none", async () => {
    const withoutCli19 = toolchainReleases(...MATRIX_CORES).filter(
      (r) => !(r.name === "@onyx/cli" && r.version === "1.9.2"),
    );
    registry.publish(...withoutCli19);
    const dir = fixturePackage("@acme/widget", ">=1.4.0 <3.0.0", ["2.3.0"]);
    const result = await testRelease(dir, matrixOptions());
    const record = (core: string, outcome: "passed" | "failed") => ({
      package: "@acme/widget",
      version: "1.2.0",
      core,
      compiler: core,
      cli: core,
      bun: Bun.version,
      outcome,
      source: "onyx-verification" as const,
      run: RUN,
    });
    expect(result.records).toEqual([
      record("1.4.0", "passed"),
      record("2.3.0", "failed"),
      record("2.4.0-rc.1", "passed"),
    ]);
    expect(result.combinations.find((c) => c.core === "1.9.2")).toMatchObject({
      status: "not-run",
      reason: "@onyx/cli 1.9.2 is not published",
    });
    expect(result.blocked).toContain(
      `@acme/widget 1.2.0 was not tested against Core 1.9.2, compiler 1.9.2, CLI 1.9.2 on Bun ${Bun.version} (latest stable 1.x): @onyx/cli 1.9.2 is not published`,
    );
  }, 60_000);
});

describe("releasing a package with nothing to test against", () => {
  test.each([
    [
      ">=1.4.0",
      "@acme/widget 1.2.0 declares no bounded Core Range (>=1.4.0), so it can't be tested",
    ],
    ["^4.0.0", "no published stable Core satisfies @acme/widget 1.2.0's Core Range ^4.0.0"],
  ])("Core Range %s blocks the release", async (range, reason) => {
    registry.publish(...toolchainReleases(...MATRIX_CORES));
    const result = await testRelease(fixturePackage("@acme/widget", range), matrixOptions());
    expect(result.blocked).toEqual([reason]);
    expect(result.records).toEqual([]);
  });
});

describe("preparing a Core release candidate", () => {
  test("a package that fails against the candidate blocks the Core release, and a package whose range excludes it is not tested", async () => {
    registry.publish(...toolchainReleases(...MATRIX_CORES));
    const widget = fixturePackage("@acme/widget", ">=1.4.0 <3.0.0", ["2.4.0-rc.1"]);
    const jobs = fixturePackage("@acme/jobs", "^2.0.0");
    const legacy = fixturePackage("@acme/legacy", "^1.4.0");
    const result = await testCoreCandidate("2.4.0-rc.1", [widget, jobs, legacy], matrixOptions());
    expect(result.packages.map((p) => [p.package, p.combinations.map((c) => c.status)])).toEqual([
      ["@acme/widget", ["failed"]],
      ["@acme/jobs", ["passed"]],
      ["@acme/legacy", []],
    ]);
    expect(result.records.map((r) => [r.package, r.core, r.outcome])).toEqual([
      ["@acme/widget", "2.4.0-rc.1", "failed"],
      ["@acme/jobs", "2.4.0-rc.1", "passed"],
    ]);
    expect(result.blocked).toEqual([
      `@acme/widget 1.2.0 failed against Core 2.4.0-rc.1, compiler 2.4.0-rc.1, CLI 2.4.0-rc.1 on Bun ${Bun.version} (candidate)`,
    ]);
  }, 60_000);
});

describe("recorded combinations", () => {
  test("onyx check on an Application reports a newly recorded combination as tested and Onyx-verified, naming its run", async () => {
    registry.publish(...toolchainReleases(...MATRIX_CORES));
    const dir = fixturePackage("@acme/widget", ">=1.4.0 <3.0.0", ["2.3.0"]);
    const result = await testRelease(dir, matrixOptions());

    const app = join(work, "app");
    mkdirSync(app);
    writeOnyxApplication(app, {
      core: "1.9.2",
      dependencies: { "@acme/widget": "1.2.0" },
      installed: {
        "node_modules/@acme/widget": onyxPackage("@acme/widget", ">=1.4.0 <3.0.0", {
          version: "1.2.0",
        }),
      },
    });
    const compilerEvidence = join(app, "node_modules/@onyx/compiler", EVIDENCE_FILE);
    writeJson(compilerEvidence, { schema: "onyx.evidence", schemaVersion: 1, records: [] });
    recordEvidence(compilerEvidence, result.records);

    const checked = checkApplication(app, {
      cli: { version: "1.9.2", manifestPath: join(app, "node_modules/@onyx/cli/package.json") },
    });
    expect(checked.compatibility?.relationships).toEqual([
      {
        package: "@acme/widget",
        version: "1.2.0",
        dependency: "@onyx/core",
        installed: "1.9.2",
        required: ">=1.4.0 <3.0.0",
        path: ["fixture-application", "@acme/widget"],
        verdict: "tested",
        evidence: [
          {
            source: "onyx-verification",
            run: RUN,
            file: "node_modules/@onyx/compiler/onyx-evidence.json",
          },
        ],
      },
    ]);
  }, 60_000);
});

describe("consumers after candidate testing", () => {
  test("a consumer still resolves, and is offered, only stable releases", async () => {
    registry.publish(
      ...toolchainReleases(...MATRIX_CORES),
      onyxRelease("@acme/widget", "1.2.0", ">=2.0.0 <3.0.0"),
      onyxRelease("@acme/widget", "1.3.0-rc.1", ">=2.4.0-rc.1 <3.0.0"),
    );
    const tested = await testCoreCandidate(
      "2.4.0-rc.1",
      [fixturePackage("@acme/widget", ">=2.0.0 <3.0.0")],
      matrixOptions(),
    );
    expect(tested.blocked).toEqual([]);

    const consumer = join(work, "consumer");
    mkdirSync(consumer);
    writeJson(join(consumer, "package.json"), {
      name: "fixture-application",
      private: true,
      dependencies: { "@onyx/core": "2.3.0", "@acme/widget": "^1.0.0" },
      devDependencies: { "@onyx/compiler": "2.3.0", "@onyx/cli": "2.3.0" },
    });
    const install = Bun.spawn([process.execPath, "install", "--ignore-scripts"], {
      cwd: consumer,
      env: matrixOptions().env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([install.stderr.text(), install.exited]);
    expect({ exitCode, stderr }).toMatchObject({ exitCode: 0 });
    const installed = async (name: string) =>
      (await Bun.file(join(consumer, "node_modules", name, "package.json")).json()).version;
    expect([await installed("@onyx/core"), await installed("@acme/widget")]).toEqual([
      "2.3.0",
      "1.2.0",
    ]);

    const conflicted = join(work, "conflicted");
    mkdirSync(conflicted);
    writeOnyxApplication(conflicted, {
      core: "1.9.2",
      dependencies: { "@acme/widget": "1.2.0" },
      installed: {
        "node_modules/@acme/widget": onyxPackage("@acme/widget", ">=2.0.0 <3.0.0", {
          version: "1.2.0",
        }),
      },
    });
    const { diagnostics } = await checkWithChoices(conflicted, {
      cli: {
        version: "1.9.2",
        manifestPath: join(conflicted, "node_modules/@onyx/cli/package.json"),
      },
      releases: releases(),
    });
    expect(diagnostics.map((d) => [d.code, d.choices])).toEqual([
      [
        "ONYX2011",
        {
          status: "computed",
          choices: [
            expect.objectContaining({
              title: "Upgrade Core, the compiler and the CLI together to 2.3.0",
            }),
          ],
        },
      ],
    ]);
  }, 60_000);
});

test("a minor cannot bypass a failed matrix by excluding the failing Core", async () => {
  const name = "@acme/widget";
  registry.publish(
    ...toolchainReleases("1.2.0", "1.6.0"),
    onyxRelease(name, "1.1.0", ">=1.2.0 <2.0.0"),
  );
  const dir = fixturePackage(name, ">=1.2.0 <2.0.0", ["1.2.0"]);
  expect((await testRelease(dir, matrixOptions())).blocked).toEqual([
    expect.stringContaining("failed against Core 1.2.0"),
  ]);
  fixturePackage(name, ">=1.6.0 <2.0.0", ["1.2.0"]);
  expect((await testRelease(dir, matrixOptions())).blocked).toEqual([]);
  const gate = Bun.spawn([process.execPath, "run", "release:narrowing", dir], {
    env: registryEnv(registry),
    stderr: "pipe",
  });
  const [code, stderr] = await Promise.all([gate.exited, gate.stderr.text()]);
  expect(code).toBe(1);
  expect(stderr).toContain("@acme/widget 1.2.0");
  expect(stderr).toContain(">=1.2.0 <2.0.0");
}, 60_000);
