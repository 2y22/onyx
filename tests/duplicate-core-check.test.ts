import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { duplicateCoreCheck, runChecks } from "../packages/compiler/src/index.ts";
import { installApplication, type Linker, pack } from "./fixture-tree.ts";
import { makeTempDir, removeDir } from "./fixture-workspace.ts";

const CORE = "@onyx/core";
const APP = "fixture-application";
let store: string;
let core15: string;
let core20: string;
/** A second tarball of Core 2.0.0, from another source, which Bun installs as its own copy. */
let core20Elsewhere: string;
const dirs: string[] = [];

beforeAll(() => {
  store = makeTempDir("onyx-dup-store-");
  core15 = pack(store, { name: CORE, version: "1.5.0" });
  core20 = pack(store, { name: CORE, version: "2.0.0" });
  core20Elsewhere = pack(store, { name: CORE, version: "2.0.0" }, "core-2.0.0-elsewhere");
});
afterAll(() => {
  for (const dir of [store, ...dirs]) removeDir(dir);
});

const dependent = (name: string, coreSpec: string) =>
  pack(store, { name, version: "1.0.0", dependencies: { [CORE]: coreSpec } });

function application(dependencies: Record<string, string>, linker: Linker): string {
  const dir = makeTempDir(`onyx-dup-${linker}-`);
  dirs.push(dir);
  installApplication(dir, dependencies, linker);
  return dir;
}

const check = (app: string) =>
  runChecks(app, {
    cli: {
      version: "0.0.0",
      manifestPath: join(app, "node_modules", "@onyx", "cli", "package.json"),
    },
    checks: [duplicateCoreCheck],
  });

describe("the duplicate Core check", () => {
  test.each(["hoisted", "isolated"] as const)(
    "passes a %s tree in which every package shares one Core",
    (linker) => {
      const app = application({ [CORE]: core20, "pkg-b": dependent("pkg-b", core20) }, linker);
      expect(check(app)).toEqual([]);
    },
    30_000,
  );

  test("rejects two copies at different versions, listing both dependency paths and versions", () => {
    const pkgA = dependent("pkg-a", core15);
    const app = application({ [CORE]: core20, "pkg-a": pkgA }, "isolated");

    const [duplicate, ...rest] = check(app);
    expect(rest).toEqual([]);
    expect(duplicate).toEqual({
      code: "ONYX2008",
      severity: "error",
      title: "2 copies of @onyx/core are installed, but an Application must resolve exactly one",
      location: { file: "package.json", line: expect.any(Number), column: 5 },
      declaration: `"pkg-a": "${pkgA}"`,
      dependencyPaths: [
        {
          path: [APP, CORE],
          installed: "2.0.0",
          required: core20,
          directory: expect.stringMatching(
            /^node_modules\/\.bun\/@onyx\+core@.*\/node_modules\/@onyx\/core$/,
          ),
        },
        {
          path: [APP, "pkg-a", CORE],
          installed: "1.5.0",
          required: core15,
          directory: expect.stringMatching(
            /^node_modules\/\.bun\/@onyx\+core@.*\/node_modules\/@onyx\/core$/,
          ),
        },
      ],
      cause:
        "The Application resolves @onyx/core 2.0.0, but 1 more copy is installed: 1.5.0. Each copy is a separate module instance, so the Application would run with more than one Core.",
      fix: `Make every package resolve the Application's @onyx/core 2.0.0: upgrade pkg-a to a release whose "@onyx/core" dependency accepts 2.0.0 (it declares "${core15}"), or change the Application's pins of Core, the compiler and the CLI to 1.5.0. Then run bun install.`,
    });
    expect(duplicate?.dependencyPaths?.[0]?.directory).not.toBe(
      duplicate?.dependencyPaths?.[1]?.directory,
    );
  }, 30_000);

  test("rejects two copies at the same version the same way", () => {
    const pkgE = dependent("pkg-e", core20Elsewhere);
    const app = application({ [CORE]: core20, "pkg-e": pkgE }, "isolated");

    const [duplicate, ...rest] = check(app);
    expect(rest).toEqual([]);
    expect(duplicate).toMatchObject({
      code: "ONYX2008",
      title: "2 copies of @onyx/core are installed, but an Application must resolve exactly one",
      declaration: `"pkg-e": "${pkgE}"`,
      dependencyPaths: [
        { path: [APP, CORE], installed: "2.0.0", required: core20 },
        { path: [APP, "pkg-e", CORE], installed: "2.0.0", required: core20Elsewhere },
      ],
      cause:
        "The Application resolves @onyx/core 2.0.0, but 1 more copy is installed: 2.0.0. Each copy is a separate module instance, so the Application would run with more than one Core.",
      fix: `Make every package resolve the Application's @onyx/core 2.0.0: deduplicate pkg-e's "@onyx/core": "${core20Elsewhere}", for example with "overrides": { "@onyx/core": "${core20}" } in the Application's package.json, which keeps every requirement because the versions are equal. Then run bun install.`,
    });
  }, 30_000);

  test("rejects an alias of Core that the hoisted linker installs as another copy", () => {
    const app = application({ [CORE]: core20, "core-alias": core20 }, "hoisted");

    const [duplicate] = check(app);
    expect(duplicate).toMatchObject({
      code: "ONYX2008",
      declaration: `"core-alias": "${core20}"`,
      dependencyPaths: [
        { path: [APP, CORE], installed: "2.0.0", directory: "node_modules/@onyx/core" },
        {
          path: [APP, "core-alias (@onyx/core)"],
          installed: "2.0.0",
          directory: "node_modules/core-alias",
        },
      ],
      fix: `Make every package resolve the Application's @onyx/core 2.0.0: remove the Application's "core-alias" dependency, an alias of @onyx/core, and import @onyx/core instead. Then run bun install.`,
    });
  }, 30_000);
});
