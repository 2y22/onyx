import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { walkInstalledTree } from "../packages/compiler/src/index.ts";
import { writeTree } from "./fixture-tree.ts";
import { makeTempDir, removeDir } from "./fixture-workspace.ts";

let app: string;
beforeEach(() => {
  app = makeTempDir("onyx-tree-");
});
afterEach(() => removeDir(app));

const summary = (tree: ReturnType<typeof walkInstalledTree>) =>
  tree.packages.map((p) => [p.name, p.version, p.manifestFile, tree.pathsTo(p)]);

describe("walkInstalledTree", () => {
  test("follows a hoisted layout, nested copies included, with every path from the Application", () => {
    writeTree(app, {
      application: { name: "app", dependencies: { a: "1.0.0", b: "1.0.0" } },
      installed: {
        "node_modules/a": { name: "a", dependencies: { x: "^2.0.0" } },
        "node_modules/a/node_modules/x": { name: "x", version: "2.0.0" },
        "node_modules/b": { name: "b", dependencies: { x: "^1.0.0", a: "1.0.0" } },
        "node_modules/x": { name: "x", version: "1.0.0" },
        // Installed but reached by no declared dependency.
        "node_modules/stray": { name: "stray" },
      },
    });

    const tree = walkInstalledTree(app);
    expect(tree.application.name).toBe("app");
    expect(summary(tree)).toEqual([
      [
        "a",
        "1.0.0",
        "node_modules/a/package.json",
        [
          ["app", "a"],
          ["app", "b", "a"],
        ],
      ],
      ["b", "1.0.0", "node_modules/b/package.json", [["app", "b"]]],
      [
        "x",
        "2.0.0",
        "node_modules/a/node_modules/x/package.json",
        [
          ["app", "a", "x"],
          ["app", "b", "a", "x"],
        ],
      ],
      ["x", "1.0.0", "node_modules/x/package.json", [["app", "b", "x"]]],
    ]);
    const [a] = tree.packages;
    expect(tree.pathTo(tree.packages[2] as never)).toEqual(["app", "a", "x"]);
    expect(tree.dependency(a as never, "x")?.version).toBe("2.0.0");
  });

  test("follows an isolated layout through its symlinks, counts one package per real directory and skips the hidden fallback", () => {
    writeTree(app, {
      application: { name: "app", dependencies: { a: "1.0.0", "alias-of-a": "npm:a@1.0.0" } },
      installed: {
        "node_modules/.bun/a@1.0.0/node_modules/a": {
          name: "a",
          peerDependencies: { core: "^1.0.0" },
          optionalDependencies: { missing: "1.0.0" },
          devDependencies: { tooling: "1.0.0" },
        },
        "node_modules/.bun/core@1.5.0/node_modules/core": { name: "core", version: "1.5.0" },
        "node_modules/.bun/tooling@1.0.0/node_modules/tooling": { name: "tooling" },
      },
      links: {
        "node_modules/a": "node_modules/.bun/a@1.0.0/node_modules/a",
        "node_modules/alias-of-a": "node_modules/.bun/a@1.0.0/node_modules/a",
        "node_modules/.bun/a@1.0.0/node_modules/core":
          "node_modules/.bun/core@1.5.0/node_modules/core",
        // The hidden fallback would let `a` reach packages it never declared.
        "node_modules/.bun/node_modules/missing":
          "node_modules/.bun/tooling@1.0.0/node_modules/tooling",
        "node_modules/.bun/node_modules/tooling":
          "node_modules/.bun/tooling@1.0.0/node_modules/tooling",
      },
    });

    const tree = walkInstalledTree(app);
    expect(summary(tree)).toEqual([
      [
        "a",
        "1.0.0",
        "node_modules/.bun/a@1.0.0/node_modules/a/package.json",
        [
          ["app", "a"],
          ["app", "alias-of-a"],
        ],
      ],
      [
        "core",
        "1.5.0",
        "node_modules/.bun/core@1.5.0/node_modules/core/package.json",
        [
          ["app", "a", "core"],
          ["app", "alias-of-a", "core"],
        ],
      ],
    ]);
    expect(tree.dependency(tree.packages[0] as never, "missing")).toBeUndefined();
  });

  test("follows the Application's devDependencies, survives cycles and treats an Application without node_modules as empty", () => {
    writeTree(app, {
      application: { name: "app", devDependencies: { a: "1.0.0" } },
      installed: {
        "node_modules/a": { name: "a", dependencies: { b: "1.0.0" } },
        "node_modules/b": { name: "b", peerDependencies: { a: "1.0.0" } },
      },
    });
    expect(summary(walkInstalledTree(app)).map(([name, , , paths]) => [name, paths])).toEqual([
      ["a", [["app", "a"]]],
      ["b", [["app", "a", "b"]]],
    ]);

    const empty = makeTempDir("onyx-tree-empty-");
    writeTree(empty, {
      application: { name: "empty", dependencies: { a: "1.0.0" } },
      installed: {},
    });
    expect(walkInstalledTree(empty).packages).toEqual([]);
    removeDir(empty);
  });
});
