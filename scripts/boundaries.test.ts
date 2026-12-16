import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeTempDir, removeDir, writeJson } from "../tests/fixture-workspace.ts";
import { checkBoundaries, checkStandalone } from "./boundaries.ts";

// Violating fixtures are built here, in temporary directories, and are never workspace packages.

interface FixturePackage {
  manifest: Record<string, unknown>;
  sources?: Record<string, string>;
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) removeDir(dir);
});

function workspace(packages: Record<string, FixturePackage>): string {
  const dir = makeTempDir("onyx-boundaries-");
  dirs.push(dir);
  writeJson(join(dir, "package.json"), {
    name: "fixture-workspace",
    private: true,
    workspaces: ["packages/*"],
  });
  for (const [path, { manifest, sources = {} }] of Object.entries(packages)) {
    mkdirSync(join(dir, path), { recursive: true });
    writeJson(join(dir, path, "package.json"), manifest);
    for (const [file, code] of Object.entries(sources)) {
      mkdirSync(dirname(join(dir, path, file)), { recursive: true });
      writeFileSync(join(dir, path, file), code);
    }
  }
  return dir;
}

function pkg(
  name: string,
  role: string | undefined,
  fields: Record<string, unknown> = {},
  sources?: Record<string, string>,
): FixturePackage {
  return {
    manifest: {
      name,
      version: "1.0.0",
      type: "module",
      exports: { ".": "./src/index.ts" },
      ...(role === undefined ? {} : { onyx: { role } }),
      ...fields,
    },
    sources: sources ?? { "src/index.ts": "export const ok = true;\n" },
  };
}

const core = () => pkg("@onyx/core", "core");

describe("checkBoundaries", () => {
  test.each([[undefined], ["http-server"]])("rejects a package whose role is %p", (role) => {
    const dir = workspace({ "packages/core": core(), "packages/queue": pkg("@onyx/queue", role) });

    expect(checkBoundaries(dir)).toEqual([
      expect.objectContaining({
        rule: "declared-role",
        package: "@onyx/queue",
        offender: "onyx.role",
      }),
    ]);
  });

  test.each([
    ["dependencies", "capability"],
    ["peerDependencies", "transport"],
    ["optionalDependencies", "capability"],
    ["devDependencies", "tooling"],
  ])("rejects Core depending on another Onyx package through %s (a %s)", (field, role) => {
    const dir = workspace({
      "packages/core": pkg("@onyx/core", "core", { [field]: { "@onyx/other": "1.0.0" } }),
      "packages/other": pkg("@onyx/other", role, { dependencies: { "@onyx/core": "1.0.0" } }),
    });

    expect(checkBoundaries(dir)).toEqual([
      expect.objectContaining({
        rule: "core-minimal",
        package: "@onyx/core",
        offender: "@onyx/other",
      }),
    ]);
  });

  test.each([
    ["capability", "dependencies"],
    ["transport", "peerDependencies"],
    ["capability", "optionalDependencies"],
  ])("rejects a %s package that depends on tooling through %s", (role, field) => {
    const dir = workspace({
      "packages/core": core(),
      "packages/testing": pkg("@onyx/testing", "tooling"),
      "packages/jobs": pkg("@onyx/jobs", role, { [field]: { "@onyx/testing": "1.0.0" } }),
    });

    expect(checkBoundaries(dir)).toEqual([
      expect.objectContaining({
        rule: "no-tooling-in-production",
        package: "@onyx/jobs",
        offender: "@onyx/testing",
      }),
    ]);
  });

  test.each([["dependencies"], ["peerDependencies"], ["optionalDependencies"]])(
    "rejects a capability package that depends on a transport package through %s",
    (field) => {
      const dir = workspace({
        "packages/core": core(),
        "packages/http": pkg("@onyx/http", "transport"),
        "packages/contracts": pkg("@onyx/contracts", "capability", {
          [field]: { "@onyx/http": "1.0.0" },
        }),
      });

      expect(checkBoundaries(dir)).toEqual([
        expect.objectContaining({
          rule: "transports-separate",
          package: "@onyx/contracts",
          offender: "@onyx/http",
        }),
      ]);
    },
  );

  test("accepts a transport built on another transport and on capabilities, and tooling that uses a transport", () => {
    const dir = workspace({
      "packages/core": core(),
      "packages/contracts": pkg("@onyx/contracts", "capability"),
      "packages/http": pkg("@onyx/http", "transport", {
        dependencies: { "@onyx/core": "1.0.0", "@onyx/contracts": "1.0.0" },
      }),
      "packages/sse": pkg("@onyx/sse", "transport", { dependencies: { "@onyx/http": "1.0.0" } }),
      "packages/testing": pkg("@onyx/testing", "tooling", {
        dependencies: { "@onyx/http": "1.0.0" },
      }),
      "packages/security": pkg("@onyx/security", "capability", {
        devDependencies: { "@onyx/http": "1.0.0" },
      }),
    });

    expect(checkBoundaries(dir)).toEqual([]);
  });

  test.each([
    ["a value import", 'import { registry } from "@onyx/core/src/registry.ts";\n'],
    ["a type-only import", 'import type { Registry } from "@onyx/core/src/registry.ts";\n'],
    [
      "a type-only import next to a type alias",
      'import type { Registry } from "@onyx/core/src/registry.ts";\nexport type Key = keyof Registry;\n',
    ],
    ["a re-export", 'export * from "@onyx/core/src/registry.ts";\n'],
    ["a dynamic import", 'export const load = () => import("@onyx/core/src/registry.ts");\n'],
  ])("rejects %s of another package's internals", (_kind, code) => {
    const dir = workspace({
      "packages/core": core(),
      "packages/jobs": pkg(
        "@onyx/jobs",
        "capability",
        { dependencies: { "@onyx/core": "1.0.0" } },
        { "src/index.ts": `// jobs\n${code}` },
      ),
    });

    const violations = checkBoundaries(dir);
    expect(violations).toEqual([
      expect.objectContaining({
        rule: "public-entry-points",
        package: "@onyx/jobs",
        offender: "@onyx/core/src/registry.ts",
      }),
    ]);
    expect(violations[0]?.message).toContain("packages/jobs/src/index.ts:2");
  });

  test("rejects a relative import that reaches into another package's files", () => {
    const dir = workspace({
      "packages/core": core(),
      "packages/jobs": pkg(
        "@onyx/jobs",
        "capability",
        {},
        { "src/index.ts": 'export { ok } from "../../core/src/index.ts";\n' },
      ),
    });

    expect(checkBoundaries(dir)).toEqual([
      expect.objectContaining({
        rule: "public-entry-points",
        package: "@onyx/jobs",
        offender: "../../core/src/index.ts",
      }),
    ]);
  });

  test("accepts imports of exported entry points, including subpath patterns, and of a package's own files", () => {
    const dir = workspace({
      "packages/core": pkg("@onyx/core", "core", {
        exports: {
          ".": "./src/index.ts",
          "./errors/*": "./src/errors/*.ts",
          "./package.json": "./package.json",
        },
      }),
      "packages/jobs": pkg(
        "@onyx/jobs",
        "capability",
        { dependencies: { "@onyx/core": "1.0.0" } },
        {
          "src/index.ts": [
            'import { ok } from "@onyx/core";',
            'import type { Failure } from "@onyx/core/errors/failure";',
            'import manifest from "@onyx/core/package.json" with { type: "json" };',
            'import { local } from "./local.ts";',
            'import { join } from "node:path";',
            "export { ok, local, join, manifest };",
            "export type { Failure };",
            "",
          ].join("\n"),
          "src/local.ts": "export const local = 1;\n",
        },
      ),
    });

    expect(checkBoundaries(dir)).toEqual([]);
  });

  test("accepts tooling in a capability package's devDependencies and tooling built on tooling", () => {
    const dir = workspace({
      "packages/core": core(),
      "packages/compiler": pkg("@onyx/compiler", "tooling", {
        dependencies: { "@onyx/core": "1.0.0" },
      }),
      "packages/testing": pkg("@onyx/testing", "tooling", {
        dependencies: { "@onyx/compiler": "1.0.0" },
      }),
      "packages/jobs": pkg("@onyx/jobs", "capability", {
        dependencies: { "@onyx/core": "1.0.0" },
        devDependencies: { "@onyx/testing": "1.0.0" },
      }),
    });

    expect(checkBoundaries(dir)).toEqual([]);
  });
});

describe("checkStandalone", () => {
  const contracts = () =>
    pkg(
      "@onyx/contracts",
      "capability",
      { peerDependencies: { "@onyx/core": "1.0.0" } },
      { "src/index.ts": 'import { ok } from "@onyx/core";\nexport const contract = ok;\n' },
    );

  test("accepts capability packages that install and load with only Core and their declared dependencies", () => {
    const dir = workspace({
      "packages/core": core(),
      "packages/contracts": contracts(),
      "packages/jobs": pkg(
        "@onyx/jobs",
        "capability",
        { dependencies: { "@onyx/core": "1.0.0", "@onyx/contracts": "1.0.0" } },
        { "src/index.ts": 'export { contract } from "@onyx/contracts";\n' },
      ),
    });

    expect(checkStandalone(dir)).toEqual([]);
  }, 60_000);

  test("rejects a capability package that imports an Onyx package it declares only for development", () => {
    const dir = workspace({
      "packages/core": core(),
      "packages/contracts": contracts(),
      "packages/jobs": pkg(
        "@onyx/jobs",
        "capability",
        {
          dependencies: { "@onyx/core": "1.0.0" },
          devDependencies: { "@onyx/contracts": "1.0.0" },
        },
        { "src/index.ts": 'export { contract } from "@onyx/contracts";\n' },
      ),
    });

    expect(checkStandalone(dir)).toEqual([
      expect.objectContaining({
        rule: "independently-usable",
        package: "@onyx/jobs",
        offender: "@onyx/contracts",
      }),
    ]);
  }, 60_000);

  test("rejects a capability package that imports Core while only a dependency of its own declares Core", () => {
    const dir = workspace({
      "packages/core": core(),
      "packages/contracts": contracts(),
      "packages/jobs": pkg(
        "@onyx/jobs",
        "capability",
        { dependencies: { "@onyx/contracts": "1.0.0" } },
        { "src/index.ts": 'export { ok } from "@onyx/core";\n' },
      ),
    });

    expect(checkStandalone(dir)).toEqual([
      expect.objectContaining({
        rule: "independently-usable",
        package: "@onyx/jobs",
        offender: "@onyx/core",
      }),
    ]);
  }, 60_000);

  test("rejects a capability package whose published files leave out a module its entry point loads", () => {
    const dir = workspace({
      "packages/core": core(),
      "packages/jobs": pkg(
        "@onyx/jobs",
        "capability",
        { files: ["src/index.ts"] },
        {
          "src/index.ts": 'export { helper } from "./helper.ts";\n',
          "src/helper.ts": "export const helper = 1;\n",
        },
      ),
    });

    expect(checkStandalone(dir)).toEqual([
      expect.objectContaining({
        rule: "independently-usable",
        package: "@onyx/jobs",
        offender: "./helper.ts",
      }),
    ]);
  }, 60_000);
});
