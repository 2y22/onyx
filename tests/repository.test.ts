import { expect, test } from "bun:test";
import { join } from "node:path";
import { checkBoundaries, checkStandalone } from "../scripts/boundaries.ts";
import { checkWorkspace } from "../scripts/lockstep.ts";

const repoRoot = join(import.meta.dir, "..");

test("the repository's Core, compiler and CLI pass the lockstep check on the pinned Bun", () => {
  expect(checkWorkspace(repoRoot, { bunVersion: Bun.version })).toEqual([]);
});

test("every workspace package declares a role and stays within the package boundaries", () => {
  expect(checkBoundaries(repoRoot)).toEqual([]);
});

test("every production workspace package installs and loads with only its declared dependencies", () => {
  expect(checkStandalone(repoRoot)).toEqual([]);
}, 60_000);
