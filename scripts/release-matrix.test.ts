import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFixturePackage } from "../tests/fixture-package.ts";
import {
  type FixtureRegistry,
  registryEnv,
  startFixtureRegistry,
  toolchainReleases,
} from "../tests/fixture-registry.ts";
import { makeTempDir, removeDir, writeJson } from "../tests/fixture-workspace.ts";

let registry: FixtureRegistry;
let work: string;
let evidence: string;
beforeEach(() => {
  registry = startFixtureRegistry(toolchainReleases("1.4.0", "1.9.2", "2.3.0", "2.4.0-rc.1"));
  work = makeTempDir("onyx-release-");
  evidence = join(work, "onyx-evidence.json");
  writeJson(evidence, { schema: "onyx.evidence", schemaVersion: 1, records: [] });
});
afterEach(() => {
  registry.stop();
  removeDir(work);
});

const RUN = "https://ci.example/onyx/actions/runs/9";

/** Runs the release matrix command as the release workflow does, against the fixture registry. */
async function releaseMatrix(args: string[]) {
  const proc = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, "release-matrix.ts"),
      ...args,
      "--evidence",
      evidence,
      "--run",
      RUN,
    ],
    {
      cwd: work,
      env: { ...registryEnv(registry), BUN_INSTALL_CACHE_DIR: join(work, ".cache") },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    proc.stdout.text(),
    proc.stderr.text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
}

const recorded = () =>
  JSON.parse(readFileSync(evidence, "utf8")).records.map(
    (r: Record<string, string>) => `${r.package} ${r.version} core ${r.core} ${r.outcome} ${r.run}`,
  );

describe("the release matrix command", () => {
  test("a failure against a mandatory combination blocks the dry-run package release, names the combination and records what ran", async () => {
    const dir = writeFixturePackage(work, "@acme/widget", ">=1.4.0 <3.0.0", ["1.4.0"]);
    const result = await releaseMatrix(["package", dir]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      `release blocked: @acme/widget 1.2.0 failed against Core 1.4.0, compiler 1.4.0, CLI 1.4.0 on Bun ${Bun.version} (minimum)`,
    );
    expect(recorded()).toEqual([
      `@acme/widget 1.2.0 core 1.4.0 failed ${RUN}`,
      `@acme/widget 1.2.0 core 1.9.2 passed ${RUN}`,
      `@acme/widget 1.2.0 core 2.3.0 passed ${RUN}`,
      `@acme/widget 1.2.0 core 2.4.0-rc.1 passed ${RUN}`,
    ]);
  }, 60_000);

  test("a passing package release succeeds", async () => {
    const dir = writeFixturePackage(work, "@acme/widget", ">=1.4.0 <3.0.0");
    const result = await releaseMatrix(["package", dir]);
    expect(result).toMatchObject({ exitCode: 0 });
    expect(result.stdout).toContain("@acme/widget 1.2.0 may be released.");
  }, 60_000);

  test("a package that fails against a Core candidate blocks that Core release", async () => {
    const widget = writeFixturePackage(work, "@acme/widget", ">=1.4.0 <3.0.0", ["2.4.0-rc.1"]);
    const result = await releaseMatrix(["core-candidate", "2.4.0-rc.1", widget]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      `release blocked: @acme/widget 1.2.0 failed against Core 2.4.0-rc.1, compiler 2.4.0-rc.1, CLI 2.4.0-rc.1 on Bun ${Bun.version} (candidate)`,
    );
    expect(recorded()).toEqual([`@acme/widget 1.2.0 core 2.4.0-rc.1 failed ${RUN}`]);
  }, 60_000);
});
