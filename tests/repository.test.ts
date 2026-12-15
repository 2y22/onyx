import { expect, test } from "bun:test";
import { join } from "node:path";
import { checkWorkspace } from "../scripts/lockstep.ts";

const repoRoot = join(import.meta.dir, "..");

test("the repository's Core, compiler and CLI pass the lockstep check on the pinned Bun", () => {
  expect(checkWorkspace(repoRoot, { bunVersion: Bun.version })).toEqual([]);
});
