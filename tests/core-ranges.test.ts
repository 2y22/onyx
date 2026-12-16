import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { runChecks } from "../packages/compiler/src/index.ts";
import type { Diagnostic } from "../packages/core/src/index.ts";
import { contradiction, onyxPackage, writeOnyxApplication } from "./fixture-tree.ts";
import { makeTempDir, removeDir } from "./fixture-workspace.ts";

let app: string;
beforeEach(() => {
  app = makeTempDir("onyx-ranges-");
});
afterEach(() => removeDir(app));

const check = (version: string) =>
  runChecks(app, {
    cli: { version, manifestPath: join(app, "node_modules", "@onyx", "cli", "package.json") },
  });

describe("Core ranges", () => {
  test("satisfiable direct and transitive ranges pass with no diagnostic at all", () => {
    writeOnyxApplication(app, {
      core: "1.5.0",
      dependencies: { "@acme/persistence": "1.0.0", "some-library": "1.0.0" },
      installed: {
        "node_modules/@acme/persistence": onyxPackage("@acme/persistence", ">=1.4.0 <2.0.0", {
          dependencies: { "@acme/sql": "1.0.0" },
        }),
        "node_modules/@acme/sql": onyxPackage("@acme/sql", "^1.2.0"),
        // A non-Onyx package that brings in an Onyx package transitively.
        "node_modules/some-library": {
          name: "some-library",
          dependencies: { "@acme/jobs": "1.0.0" },
        },
        "node_modules/@acme/jobs": onyxPackage("@acme/jobs", "1.x"),
      },
    });
    expect(check("1.5.0")).toEqual([]);
  });

  test("rejects a third-party package with no Core range, pointing at its dependency on Core and suggesting a bounded range", () => {
    writeOnyxApplication(app, {
      core: "1.5.0",
      dependencies: { "@third/no-range": "1.0.0" },
      installed: {
        "node_modules/@third/no-range": {
          name: "@third/no-range",
          dependencies: { "@onyx/core": "latest" },
        },
      },
    });
    expect(check("1.5.0")).toEqual([
      {
        code: "ONYX2008",
        severity: "error",
        title: "@third/no-range declares no Core range",
        location: { file: "node_modules/@third/no-range/package.json", line: 5, column: 5 },
        declaration: '"@onyx/core": "latest"',
        path: ["fixture-application", "@third/no-range"],
        versions: [{ package: "@onyx/core", installed: "1.5.0", required: "a bounded range" }],
        cause:
          "@third/no-range depends on Core in its dependencies but declares no Core range. Every Onyx package declares the Core versions it supports as a bounded range on @onyx/core in its peerDependencies.",
        fix: 'Use a release of @third/no-range that declares "@onyx/core": ">=1.5.0 <2.0.0" in its peerDependencies, or ask its maintainers to declare it there instead of in dependencies.',
      },
    ]);
  });

  test.each([
    [">=1.4.0", ">=1.4.0 <2.0.0"],
    ["*", ">=1.5.0 <2.0.0"],
    ["workspace:*", ">=1.5.0 <2.0.0"],
    [">=1.4.0 <2.0.0 || >=3.0.0", ">=1.4.0 <2.0.0"],
  ])("rejects the unbounded Core range %p and suggests %p", (range, suggested) => {
    writeOnyxApplication(app, {
      core: "1.5.0",
      dependencies: { "@third/unbounded": "1.0.0" },
      installed: { "node_modules/@third/unbounded": onyxPackage("@third/unbounded", range) },
    });
    expect(check("1.5.0")).toEqual([
      {
        code: "ONYX2009",
        severity: "error",
        title: `@third/unbounded declares the unbounded Core range "${range}"`,
        location: { file: "node_modules/@third/unbounded/package.json", line: 5, column: 5 },
        declaration: `"@onyx/core": "${range}"`,
        path: ["fixture-application", "@third/unbounded"],
        versions: [{ package: "@onyx/core", installed: "1.5.0", required: range }],
        cause:
          "A Core range must be a semver range with an upper bound, such as >=1.4.0 <2.0.0, so that no future major of Core is assumed to be compatible.",
        fix: `Use a release of @third/unbounded that declares a bounded range such as "@onyx/core": "${suggested}" in its peerDependencies, or ask its maintainers to.`,
      },
    ]);
  });

  test("rejects a transitive package that requires >=1.6.0 <2.0.0 while Core 1.5.0 is installed", () => {
    writeOnyxApplication(app, {
      core: "1.5.0",
      dependencies: { "@acme/jobs": "1.0.0" },
      installed: {
        "node_modules/@acme/jobs": onyxPackage("@acme/jobs", ">=1.4.0 <2.0.0", {
          dependencies: { "@acme/adapter": "1.0.0" },
        }),
        "node_modules/@acme/adapter": onyxPackage("@acme/adapter", ">=1.6.0 <2.0.0"),
      },
    });
    expect(check("1.5.0")).toEqual([
      {
        code: "ONYX2010",
        severity: "error",
        title: "@acme/adapter requires Core >=1.6.0 <2.0.0, but Core 1.5.0 is installed",
        location: { file: "node_modules/@acme/adapter/package.json", line: 5, column: 5 },
        declaration: '"@onyx/core": ">=1.6.0 <2.0.0"',
        path: ["fixture-application", "@acme/jobs", "@acme/adapter"],
        versions: [{ package: "@onyx/core", installed: "1.5.0", required: ">=1.6.0 <2.0.0" }],
        cause:
          "The Application installs one Core, 1.5.0, which is outside the Core range that @acme/adapter declares.",
        fix: "Upgrade Core, the compiler and the CLI together to one exact version in >=1.6.0 <2.0.0, or use a release of @acme/adapter whose Core range includes 1.5.0.",
      },
    ]);
  });

  test("reports contradictory transitive ranges as one conflict, with both chains, the installed Core and both ranges", () => {
    writeOnyxApplication(app, contradiction());
    expect(check("1.5.0")).toEqual([CONTRADICTION]);
  });
});

const CONTRADICTION: Diagnostic = {
  code: "ONYX2011",
  severity: "error",
  title: "@acme/x and @acme/y require Core ranges that no one Core satisfies",
  location: { file: "node_modules/@acme/y/package.json", line: 5, column: 5 },
  declaration: '"@onyx/core": ">=2.0.0 <3.0.0"',
  path: ["fixture-application", "@acme/b", "@acme/y"],
  versions: [
    {
      package: "@onyx/core",
      installed: "1.5.0",
      required: ">=1.4.0 <2.0.0",
      path: ["fixture-application", "@acme/a", "@acme/x"],
    },
    {
      package: "@onyx/core",
      installed: "1.5.0",
      required: ">=2.0.0 <3.0.0",
      path: ["fixture-application", "@acme/b", "@acme/y"],
    },
  ],
  cause:
    "@acme/x requires Core >=1.4.0 <2.0.0 and @acme/y requires Core >=2.0.0 <3.0.0. The ranges don't overlap, and an Application resolves exactly one Core, so no install satisfies both.",
  fix: "Use releases of @acme/x and @acme/y, or of the packages that bring them in, whose Core ranges overlap. Installing a second Core never resolves this.",
};
