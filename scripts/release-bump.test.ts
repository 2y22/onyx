import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  installWorkspace,
  lockstepSpec,
  makeTempDir,
  removeDir,
  writeWorkspace,
} from "../tests/fixture-workspace.ts";
import { bumpLockstep, checkWorkspace } from "./lockstep.ts";

const dirs: string[] = [];
function installedFixture(version: string): string {
  const dir = makeTempDir();
  dirs.push(dir);
  writeWorkspace(dir, lockstepSpec(version));
  installWorkspace(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) removeDir(dir);
});

function manifest(dir: string, path: string) {
  return JSON.parse(readFileSync(join(dir, path, "package.json"), "utf8"));
}

describe("bumpLockstep", () => {
  test.each([
    ["patch", "1.2.4"],
    ["minor", "1.3.0"],
    ["major", "2.0.0"],
    ["2.0.0-rc.1", "2.0.0-rc.1"],
  ])(
    "a %s bump moves Core, compiler, CLI, their internal dependencies and bun.lock to %s",
    (bump, expected) => {
      const dir = installedFixture("1.2.3");

      expect(bumpLockstep(dir, bump)).toBe(expected);

      expect(manifest(dir, "packages/core").version).toBe(expected);
      expect(manifest(dir, "packages/compiler")).toMatchObject({
        version: expected,
        dependencies: { "@onyx/core": expected },
      });
      expect(manifest(dir, "packages/cli")).toMatchObject({
        version: expected,
        dependencies: { "@onyx/core": expected, "@onyx/compiler": expected },
      });
      expect(checkWorkspace(dir, { bunVersion: "1.4.5" })).toEqual([]);
    },
    20_000,
  );

  test.each([["banana"], ["^1.3.0"], ["1.2.3"], ["1.0.0"]])(
    "refuses %p, which is not a newer exact version, and changes nothing",
    (bump) => {
      const dir = installedFixture("1.2.3");

      expect(() => bumpLockstep(dir, bump)).toThrow();
      expect(manifest(dir, "packages/cli").version).toBe("1.2.3");
    },
  );
});
test("release:bump records migration guidance by package and clears it at the next bump", () => {
  const dir = installedFixture("1.2.3");
  const note = { change: "Removed old hook", migration: "Use register instead" };
  writeFileSync(join(dir, "notes.json"), JSON.stringify({ "@onyx/core": [note] }));
  const result = Bun.spawnSync(
    [
      process.execPath,
      "--no-install",
      join(import.meta.dir, "release-bump.ts"),
      "major",
      "notes.json",
    ],
    { cwd: dir, env: process.env, stdout: "pipe", stderr: "pipe" },
  );
  expect(result.success, result.stderr.toString()).toBe(true);
  expect(manifest(dir, "packages/core").onyx.breakingChanges).toEqual([note]);
  expect(manifest(dir, "packages/compiler").onyx.breakingChanges).toEqual([]);
  bumpLockstep(dir, "patch");
  expect(manifest(dir, "packages/core").onyx.breakingChanges).toEqual([]);
});
test("a missing migration or a misspelled package blocks the bump before any edits", () => {
  const dir = installedFixture("1.2.3");
  expect(() =>
    bumpLockstep(dir, "major", { "@onyx/cli": [{ change: "Removed command" }] }),
  ).toThrow("migration");
  expect(() => bumpLockstep(dir, "major", { "@onyx/cl": [] })).toThrow("@onyx/cl");
  expect(manifest(dir, "packages/core").version).toBe("1.2.3");
});
