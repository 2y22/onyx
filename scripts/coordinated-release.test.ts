import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { registryReleases, releaseSnapshot } from "../packages/compiler/src/index.ts";
import { registryEnv, startFixtureRegistry } from "../tests/fixture-registry.ts";
import {
  lockstepSpec,
  makeTempDir,
  removeDir,
  writeJson,
  writeWorkspace,
} from "../tests/fixture-workspace.ts";

let root: string;
const run = "ci/261";
const snapshot = {
  core: "1.5.0",
  compiler: "1.5.0",
  cli: "1.5.0",
  bun: Bun.version,
  packages: { "@onyx/jobs": "2.0.0" },
  run,
};
const evidence = () => Bun.file(join(root, "packages/compiler/onyx-evidence.json")).json();
beforeEach(async () => {
  root = makeTempDir();
  const spec = lockstepSpec("1.5.0");
  spec.members["packages/jobs"] = {
    name: "@onyx/jobs",
    version: "2.0.0",
    peerDependencies: { "@onyx/core": "1.x" },
  };
  writeWorkspace(root, spec);
  for (const name of ["core", "compiler", "jobs"])
    await Bun.write(join(root, "packages", name, "index.ts"), "export {}");
  writeJson(join(root, "packages/compiler/onyx-evidence.json"), {
    schema: "onyx.evidence",
    schemaVersion: 1,
    records: [],
  });
  await Bun.write(
    join(root, "integration.test.ts"),
    `
    import { test, expect } from "bun:test";
    test("evidence is staged only after the suite passes", async () => {
      const evidence = await Bun.file("packages/compiler/onyx-evidence.json").json();
      const compiler = await Bun.file("packages/compiler/package.json").json();
      expect(evidence.snapshot).toBeUndefined();
      expect(compiler.onyx?.snapshot).toBeUndefined();
    });`,
  );
});
afterEach(() => removeDir(root));

async function release() {
  const registry = startFixtureRegistry();
  try {
    const proc = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "release-matrix.ts"),
        "coordinated",
        "1.5.0",
        "--run",
        run,
      ],
      { cwd: root, env: registryEnv(registry), stdout: "ignore", stderr: "pipe" },
    );
    const [exitCode, stderr] = await Promise.all([proc.exited, proc.stderr.text()]);
    return { exitCode, stderr };
  } finally {
    registry.stop();
  }
}

test("a coordinated release publishes only the exact combination that passed together", async () => {
  expect(await release()).toEqual({ exitCode: 0, stderr: "" });
  expect(await evidence()).toMatchObject({ records: [], snapshot });
});

test("a failing integration suite blocks the release and publishes no Ecosystem Snapshot", async () => {
  await Bun.write(
    join(root, "failure.test.ts"),
    'import {test} from "bun:test"; test("jobs",()=>{throw Error("jobs failed")})',
  );
  const result = await release();
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("jobs failed");
  expect((await evidence()).snapshot).toBeUndefined();
});

test("a package range cannot stand in for an exact exercised version", async () => {
  writeJson(join(root, "packages/jobs/package.json"), {
    name: "@onyx/jobs",
    version: "2.x",
    peerDependencies: { "@onyx/core": "1.x" },
  });
  expect((await release()).exitCode).toBe(1);
  expect((await evidence()).snapshot).toBeUndefined();
});

test("an earlier compiler release retains its own snapshot after a newer release", async () => {
  expect((await release()).exitCode).toBe(0);
  const older = await Bun.file(join(root, "packages/compiler/package.json")).json();
  const registry = startFixtureRegistry([
    older,
    {
      name: "@onyx/compiler",
      version: "1.6.0",
      onyx: {
        snapshot: { ...snapshot, core: "1.6.0", compiler: "1.6.0", cli: "1.6.0", packages: {} },
      },
    },
  ]);
  try {
    const source = registryReleases({ default: { url: registry.url } });
    expect(await releaseSnapshot(source, "1.5.0")).toEqual(snapshot);
    expect(await releaseSnapshot(source, "1.6.0")).toMatchObject({ core: "1.6.0", packages: {} });
    expect(await releaseSnapshot(source, "1.4.0")).toBeUndefined();
  } finally {
    registry.stop();
  }
});

test("a First-party Package that cannot load with the others prevents a snapshot even if other suites pass", async () => {
  await Bun.write(join(root, "packages/jobs/index.ts"), 'throw Error("jobs cannot load")');
  const result = await release();
  expect(result.stderr).toContain("jobs cannot load");
  expect((await evidence()).snapshot).toBeUndefined();
});

test("integration cannot certify a First-party Package outside its Core Range", async () => {
  writeJson(join(root, "packages/jobs/package.json"), {
    name: "@onyx/jobs",
    version: "2.0.0",
    peerDependencies: { "@onyx/core": "2.x" },
  });
  const result = await release();
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("ONYX2011");
  expect((await evidence()).snapshot).toBeUndefined();
});
