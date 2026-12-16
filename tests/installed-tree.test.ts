import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  type InstalledTree,
  pathLabels,
  readInstalledTree,
} from "../packages/compiler/src/index.ts";
import { installApplication, type Linker, pack } from "./fixture-tree.ts";
import { makeTempDir, removeDir } from "./fixture-workspace.ts";

const CORE = "@onyx/core";
let store: string;
let specs: Record<string, string>;
const dirs: string[] = [];

beforeAll(() => {
  store = makeTempDir("onyx-tree-store-");
  const core15 = pack(store, { name: CORE, version: "1.5.0" });
  const core20 = pack(store, { name: CORE, version: "2.0.0" });
  specs = {
    core15,
    core20,
    pkgA: pack(store, { name: "pkg-a", version: "1.0.0", dependencies: { [CORE]: core15 } }),
    pkgB: pack(store, { name: "pkg-b", version: "1.0.0", dependencies: { [CORE]: core20 } }),
  };
});
afterAll(() => {
  for (const dir of [store, ...dirs]) removeDir(dir);
});

function application(dependencies: Record<string, string>, linker: Linker): string {
  const dir = makeTempDir(`onyx-tree-${linker}-`);
  dirs.push(dir);
  installApplication(dir, dependencies, linker);
  return dir;
}

/** Each installed copy of `name`: its version, where it is and every path that reaches it. */
function copies(tree: InstalledTree, name: string) {
  return tree.named(name).map((p) => ({
    version: p.version,
    dir: p.relativeDir,
    paths: tree.pathsTo(p).map(pathLabels),
  }));
}

describe("the installed dependency tree", () => {
  test.each(["hoisted", "isolated"] as const)(
    "under the %s linker, finds one copy of a package that every dependent shares",
    (linker) => {
      const app = application(
        { [CORE]: specs.core20 as string, "pkg-b": specs.pkgB as string },
        linker,
      );
      const tree = readInstalledTree(app);
      expect(tree.root.name).toBe("fixture-application");
      expect(copies(tree, CORE)).toEqual([
        {
          version: "2.0.0",
          dir: expect.stringMatching(/^node_modules\//),
          paths: [
            ["fixture-application", CORE],
            ["fixture-application", "pkg-b", CORE],
          ],
        },
      ]);
    },
    30_000,
  );

  test("under the hoisted linker, a nested copy and an alias are separate copies, even at one version", () => {
    const app = application(
      {
        [CORE]: specs.core20 as string,
        "pkg-a": specs.pkgA as string,
        "core-alias": specs.core20 as string,
      },
      "hoisted",
    );
    expect(copies(readInstalledTree(app), CORE)).toEqual([
      { version: "2.0.0", dir: "node_modules/@onyx/core", paths: [["fixture-application", CORE]] },
      {
        version: "2.0.0",
        dir: "node_modules/core-alias",
        paths: [["fixture-application", `core-alias (${CORE})`]],
      },
      {
        version: "1.5.0",
        dir: "node_modules/pkg-a/node_modules/@onyx/core",
        paths: [["fixture-application", "pkg-a", CORE]],
      },
    ]);
  }, 30_000);

  test("under the isolated linker, one version is one copy, and two versions are two", () => {
    const app = application(
      {
        [CORE]: specs.core20 as string,
        "pkg-a": specs.pkgA as string,
        "core-alias": specs.core20 as string,
      },
      "isolated",
    );
    const found = copies(readInstalledTree(app), CORE);
    expect(found.map((c) => [c.version, c.paths])).toEqual([
      [
        "2.0.0",
        [
          ["fixture-application", CORE],
          ["fixture-application", `core-alias (${CORE})`],
        ],
      ],
      ["1.5.0", [["fixture-application", "pkg-a", CORE]]],
    ]);
    for (const copy of found) expect(copy.dir).toStartWith("node_modules/.bun/");
  }, 30_000);

  test("a dependency the install doesn't provide is unresolved, even when Bun's hidden fallback links it", () => {
    const pkgC = pack(store, {
      name: "pkg-c",
      version: "1.0.0",
      peerDependencies: { "pkg-b": "1.0.0" },
      peerDependenciesMeta: { "pkg-b": { optional: true } },
    });
    // pkg-b is installed only for pkg-d, so the Application's own node_modules doesn't hold it.
    const pkgD = pack(store, {
      name: "pkg-d",
      version: "1.0.0",
      dependencies: { "pkg-b": specs.pkgB as string },
    });
    const app = application({ "pkg-c": pkgC, "pkg-d": pkgD }, "isolated");
    const variant = readdirSync(join(app, "node_modules", ".bun")).find((d) =>
      d.startsWith("pkg-c@"),
    );
    // Bun links a present optional peer; unlinking it leaves only the hidden fallback.
    rmSync(join(app, "node_modules", ".bun", variant as string, "node_modules", "pkg-b"));
    expect(existsSync(join(app, "node_modules", ".bun", "node_modules", "pkg-b"))).toBe(true);

    const [c] = readInstalledTree(app).named("pkg-c");
    expect(c?.dependencies).toEqual([
      expect.objectContaining({
        name: "pkg-b",
        spec: "1.0.0",
        kind: "peerDependencies",
        optional: true,
        target: undefined,
      }),
    ]);
  }, 30_000);
});
