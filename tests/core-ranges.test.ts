import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runChecks } from "../packages/compiler/src/index.ts";
import type { Diagnostic } from "../packages/core/src/index.ts";
import {
  contradiction,
  onyxPackage,
  type PackageSpec,
  writeOnyxApplication,
} from "./fixture-tree.ts";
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
        code: "ONYX2009",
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
        code: "ONYX2010",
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
        code: "ONYX2011",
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

  test("passes two unrelated Extensions whose own ranges are satisfied, though neither declares the other", () => {
    writeOnyxApplication(app, {
      core: "1.5.0",
      dependencies: { "@acme/persistence": "1.0.0", "@other/messaging": "3.0.0" },
      installed: {
        "node_modules/@acme/persistence": onyxPackage("@acme/persistence", ">=1.4.0 <2.0.0"),
        "node_modules/@other/messaging": onyxPackage("@other/messaging", ">=1.5.0 <1.6.0", {
          version: "3.0.0",
        }),
      },
    });
    expect(check("1.5.0")).toEqual([]);
  });
});

describe("Onyx dependencies", () => {
  /** @acme/sessions with the given dependencies on other Onyx packages, and what is installed. */
  const sessions = (extra: Partial<PackageSpec>, installed: Record<string, PackageSpec> = {}) =>
    writeOnyxApplication(app, {
      core: "1.5.0",
      dependencies: { "@acme/sessions": "1.0.0" },
      installed: {
        "node_modules/@acme/sessions": onyxPackage("@acme/sessions", ">=1.4.0 <2.0.0", extra),
        ...installed,
      },
    });
  const metrics = (version: string) => ({
    "node_modules/@acme/metrics": onyxPackage("@acme/metrics", ">=1.4.0 <2.0.0", { version }),
  });

  test("passes an absent optional dependency, as an optional peer or in optionalDependencies", () => {
    sessions({
      peerDependencies: { "@acme/metrics": ">=1.0.0 <2.0.0" },
      peerDependenciesMeta: { "@acme/metrics": { optional: true } },
      optionalDependencies: { "@acme/tracing": "^1.0.0" },
    });
    expect(check("1.5.0")).toEqual([]);
  });

  test("passes present dependencies inside their ranges", () => {
    sessions(
      {
        peerDependencies: { "@acme/metrics": ">=1.0.0 <2.0.0" },
        peerDependenciesMeta: { "@acme/metrics": { optional: true } },
      },
      metrics("1.2.0"),
    );
    expect(check("1.5.0")).toEqual([]);
  });

  test("rejects a present optional dependency outside its range", () => {
    sessions(
      {
        peerDependencies: { "@acme/metrics": ">=2.0.0 <3.0.0" },
        peerDependenciesMeta: { "@acme/metrics": { optional: true } },
      },
      metrics("1.2.0"),
    );
    expect(check("1.5.0")).toEqual([
      {
        code: "ONYX2014",
        severity: "error",
        title: "@acme/sessions requires @acme/metrics >=2.0.0 <3.0.0, but 1.2.0 is installed",
        location: { file: "node_modules/@acme/sessions/package.json", line: 6, column: 5 },
        declaration: '"@acme/metrics": ">=2.0.0 <3.0.0"',
        path: ["fixture-application", "@acme/sessions", "@acme/metrics"],
        versions: [{ package: "@acme/metrics", installed: "1.2.0", required: ">=2.0.0 <3.0.0" }],
        cause:
          "@acme/sessions declares @acme/metrics >=2.0.0 <3.0.0 in its peerDependencies, and the installed @acme/metrics 1.2.0 is outside it. An optional dependency may be absent, but one that is present must satisfy its range.",
        fix: "Install a version of @acme/metrics in >=2.0.0 <3.0.0, or use a release of @acme/sessions whose range for it includes 1.2.0.",
      },
    ]);
  });

  test("rejects a missing required dependency", () => {
    sessions({ peerDependencies: { "@acme/security": "^1.0.0" } });
    expect(check("1.5.0")).toEqual([
      {
        code: "ONYX2013",
        severity: "error",
        title: "@acme/sessions requires @acme/security, which is not installed",
        location: { file: "node_modules/@acme/sessions/package.json", line: 6, column: 5 },
        declaration: '"@acme/security": "^1.0.0"',
        path: ["fixture-application", "@acme/sessions", "@acme/security"],
        versions: [{ package: "@acme/security", required: "^1.0.0" }],
        cause:
          "@acme/sessions declares @acme/security ^1.0.0 as a required dependency in its peerDependencies, and nothing installed resolves it.",
        fix: 'Add "@acme/security" at a version in ^1.0.0 to the Application\'s dependencies, then run bun install.',
      },
    ]);
  });

  test("rejects a required Onyx dependency in dependencies that is outside its range", () => {
    sessions({ dependencies: { "@acme/metrics": "^2.0.0" } }, metrics("1.2.0"));
    expect(check("1.5.0").map((d) => [d.code, d.title])).toEqual([
      ["ONYX2014", "@acme/sessions requires @acme/metrics ^2.0.0, but 1.2.0 is installed"],
    ]);
  });
});

const CONTRADICTION: Diagnostic = {
  code: "ONYX2012",
  severity: "error",
  title: "@acme/x and @acme/y require Core ranges that no one Core satisfies",
  location: { file: "node_modules/@acme/y/package.json", line: 5, column: 5 },
  declaration: '"@onyx/core": ">=2.0.0 <3.0.0"',
  path: ["fixture-application", "@acme/b", "@acme/y"],
  versions: [{ package: "@onyx/core", installed: "1.5.0" }],
  dependencyPaths: [
    {
      path: ["fixture-application", "@acme/a", "@acme/x", "@onyx/core"],
      installed: "1.5.0",
      required: ">=1.4.0 <2.0.0",
      directory: "node_modules/@onyx/core",
    },
    {
      path: ["fixture-application", "@acme/b", "@acme/y", "@onyx/core"],
      installed: "1.5.0",
      required: ">=2.0.0 <3.0.0",
      directory: "node_modules/@onyx/core",
    },
  ],
  cause:
    "@acme/x requires Core >=1.4.0 <2.0.0 and @acme/y requires Core >=2.0.0 <3.0.0. The ranges don't overlap, and an Application resolves exactly one Core, so no install satisfies both.",
  fix: "Use releases of @acme/x and @acme/y, or of the packages that bring them in, whose Core ranges overlap. Installing a second Core never resolves this.",
};

describe("Prerelease Consent", () => {
  const rc = (range: string, onyx?: unknown, extra: Partial<PackageSpec> = {}) =>
    writeOnyxApplication(app, {
      core: "2.1.0-rc.1",
      onyx,
      dependencies: { "@acme/adapter": "1.0.0" },
      installed: { "node_modules/@acme/adapter": onyxPackage("@acme/adapter", range, extra) },
    });

  test.each([">=2.0.0 <3.0.0", ">=2.1.0-rc.0 <3.0.0"])(
    "a prerelease Core fails the range %p without consent, even one that names a prerelease",
    (range) => {
      rc(range);
      expect(check("2.1.0-rc.1")).toEqual([
        {
          code: "ONYX2011",
          severity: "error",
          title: `@acme/adapter requires Core ${range}, but Core 2.1.0-rc.1 is installed`,
          location: { file: "node_modules/@acme/adapter/package.json", line: 5, column: 5 },
          declaration: `"@onyx/core": "${range}"`,
          path: ["fixture-application", "@acme/adapter"],
          versions: [{ package: "@onyx/core", installed: "2.1.0-rc.1", required: range }],
          cause:
            "The installed Core 2.1.0-rc.1 is a prerelease, and the Application has not consented to prereleases of @onyx/core, so it satisfies no range.",
          fix: `Install a stable version of Core, the compiler and the CLI in ${range}, or consent by listing "@onyx/core" in "onyx": { "prereleases": [...] } in the Application's package.json.`,
        },
      ]);
    },
  );

  test("a prerelease Core passes with the Application's consent to prereleases of Core", () => {
    rc(">=2.0.0 <3.0.0", { prereleases: ["@onyx/core"] });
    expect(check("2.1.0-rc.1")).toEqual([]);
  });

  test("consent to one package's prereleases is not consent to another's", () => {
    rc(">=2.0.0 <3.0.0", { prereleases: ["@acme/adapter"] });
    expect(check("2.1.0-rc.1").map((d) => d.code)).toEqual(["ONYX2011"]);
  });

  test("consent still requires the prerelease to be inside the range", () => {
    rc(">=2.2.0 <3.0.0", { prereleases: ["@onyx/core"] });
    expect(check("2.1.0-rc.1").map((d) => d.code)).toEqual(["ONYX2011"]);
  });

  test("a prerelease Onyx dependency needs consent too", () => {
    writeOnyxApplication(app, {
      core: "1.5.0",
      dependencies: { "@acme/sessions": "1.0.0" },
      installed: {
        "node_modules/@acme/sessions": onyxPackage("@acme/sessions", ">=1.4.0 <2.0.0", {
          peerDependencies: { "@acme/metrics": ">=1.0.0 <2.0.0" },
        }),
        "node_modules/@acme/metrics": onyxPackage("@acme/metrics", ">=1.4.0 <2.0.0", {
          version: "1.3.0-beta.2",
        }),
      },
    });
    expect(check("1.5.0").map((d) => d.code)).toEqual(["ONYX2014"]);
  });

  test.each([true, "@onyx/core", [1], { "@onyx/core": true }])(
    "rejects consent written as %p instead of a list of package names",
    (prereleases) => {
      rc(">=2.0.0 <3.0.0", { prereleases });
      const [consent, ...rest] = check("2.1.0-rc.1");
      expect(consent).toEqual({
        code: "ONYX2015",
        severity: "error",
        title: '"onyx.prereleases" must be a list of package names',
        location: { file: "package.json", line: 6, column: 5 },
        declaration: `"prereleases": ${JSON.stringify(prereleases, null, 2).replaceAll("\n", "\n    ")}`,
        cause: `The Application's package.json sets "onyx.prereleases" to ${JSON.stringify(prereleases)}. Prerelease Consent names each package whose prereleases the Application accepts, so no other value is read as consent.`,
        fix: 'Write it as a list, such as "prereleases": ["@onyx/core"], or remove it to accept only stable releases.',
      });
      // Without valid consent, the prerelease Core is still rejected.
      expect(rest.map((d) => d.code)).toEqual(["ONYX2011"]);
    },
  );
});

test("never downgrades, re-pins or removes anything: a failing check leaves the Application untouched", () => {
  writeOnyxApplication(app, contradiction());
  const snapshot = () =>
    [...new Bun.Glob("**/package.json").scanSync({ cwd: app, dot: true })]
      .sort()
      .map((file) => [file, readFileSync(join(app, file), "utf8")]);
  const before = snapshot();
  expect(check("1.5.0").length).toBeGreaterThan(0);
  expect(snapshot()).toEqual(before);
});
