import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Check, runChecks } from "../packages/compiler/src/index.ts";
import { pinnedApplication, writeApplication } from "./fixture-application.ts";
import { makeTempDir, removeDir } from "./fixture-workspace.ts";

let app: string;
beforeEach(() => {
  app = makeTempDir("onyx-check-");
});
afterEach(() => removeDir(app));

/** The CLI as if it ran from the Application's own install. */
const localCli = (version: string) => ({
  version,
  manifestPath: join(app, "node_modules", "@onyx", "cli", "package.json"),
});

/** A CLI installed elsewhere, such as `bun add -g @onyx/cli`. */
const globalCli = (version: string) => ({
  version,
  manifestPath: "/home/someone/.bun/install/global/node_modules/@onyx/cli/package.json",
});

// writeApplication puts the three pins on these lines of package.json, keys at column 5.
const at = (line: number) => ({ file: "package.json", line, column: 5 });
const CORE_PIN = at(6);
const COMPILER_PIN = at(9);
const CLI_PIN = at(10);

describe("the toolchain check", () => {
  test("passes an Application that pins and installs one exact version of all three", () => {
    writeApplication(app, pinnedApplication("1.2.3"));
    expect(runChecks(app, { cli: localCli("1.2.3") })).toEqual([]);
  });

  test("rejects a range pin and suggests the exact installed version", () => {
    const spec = pinnedApplication("1.2.3");
    spec.pins.core = "^1.2.0";
    writeApplication(app, spec);

    expect(runChecks(app, { cli: localCli("1.2.3") })).toEqual([
      {
        code: "ONYX2001",
        severity: "error",
        title: '@onyx/core is pinned to "^1.2.0", not an exact version',
        location: CORE_PIN,
        declaration: '"@onyx/core": "^1.2.0"',
        path: ["fixture-application", "@onyx/core"],
        versions: [{ package: "@onyx/core", installed: "1.2.3", required: "an exact version" }],
        cause:
          "Core, the compiler and the CLI must share one exact version, so a range, tag or other specifier is never accepted.",
        fix: 'Change the pin to "@onyx/core": "1.2.3", then run bun install.',
      },
    ]);
  });

  test.each(["~1.2.3", ">=1.2.3 <2.0.0", "latest", "workspace:*", "v1.2.3", "=1.2.3"])(
    "rejects the inexact pin %p",
    (pin) => {
      const spec = pinnedApplication("1.2.3");
      spec.pins.compiler = pin;
      writeApplication(app, spec);
      const codes = runChecks(app, { cli: localCli("1.2.3") }).map((d) => d.code);
      expect(codes).toEqual(["ONYX2001"]);
    },
  );

  test("rejects exact pins that name different versions", () => {
    const spec = pinnedApplication("1.2.3");
    spec.pins.cli = "1.2.4";
    writeApplication(app, spec);

    const [pins, install] = runChecks(app, { cli: localCli("1.2.3") });
    expect(pins).toMatchObject({
      code: "ONYX2002",
      location: CLI_PIN,
      declaration: '"@onyx/cli": "1.2.4"',
      versions: [
        { package: "@onyx/core", installed: "1.2.3", required: "1.2.3" },
        { package: "@onyx/compiler", installed: "1.2.3", required: "1.2.3" },
        { package: "@onyx/cli", installed: "1.2.3", required: "1.2.4" },
      ],
    });
    expect(install).toBeUndefined();
  });

  test("rejects installed versions that differ from each other (stale tools)", () => {
    const spec = pinnedApplication("1.2.3");
    spec.installed.compiler = "1.2.2";
    writeApplication(app, spec);

    expect(runChecks(app, { cli: localCli("1.2.3") })).toEqual([
      {
        code: "ONYX2003",
        severity: "error",
        title: "The installed Core, compiler and CLI are different versions",
        location: COMPILER_PIN,
        declaration: '"@onyx/compiler": "1.2.3"',
        path: ["fixture-application", "@onyx/compiler"],
        versions: [
          { package: "@onyx/core", installed: "1.2.3", required: "1.2.3" },
          { package: "@onyx/compiler", installed: "1.2.2", required: "1.2.3" },
          { package: "@onyx/cli", installed: "1.2.3", required: "1.2.3" },
        ],
        cause:
          "@onyx/compiler 1.2.2 is installed next to @onyx/core 1.2.3. The three release together and only work at one exact version.",
        fix: "Run bun install so that all three install at the pinned 1.2.3.",
      },
    ]);
  });

  test("rejects an install that agrees with itself but not with the pins", () => {
    writeApplication(app, {
      pins: { core: "1.3.0", compiler: "1.3.0", cli: "1.3.0" },
      installed: { core: "1.2.3", compiler: "1.2.3", cli: "1.2.3" },
    });

    const diagnostics = runChecks(app, { cli: localCli("1.2.3") });
    expect(diagnostics.map((d) => [d.code, d.location, d.versions])).toEqual([
      ["ONYX2004", CORE_PIN, [{ package: "@onyx/core", installed: "1.2.3", required: "1.3.0" }]],
      [
        "ONYX2004",
        COMPILER_PIN,
        [{ package: "@onyx/compiler", installed: "1.2.3", required: "1.3.0" }],
      ],
      ["ONYX2004", CLI_PIN, [{ package: "@onyx/cli", installed: "1.2.3", required: "1.3.0" }]],
    ]);
    expect(diagnostics[0]).toMatchObject({
      title: "@onyx/core 1.2.3 is installed, but 1.3.0 is pinned",
      declaration: '"@onyx/core": "1.3.0"',
      fix: 'Run bun install to install the pinned 1.3.0. To move to 1.2.3 instead, change the pins of all three to "1.2.3".',
    });
  });

  test("rejects a missing pin and a pinned tool that is not installed", () => {
    const spec = pinnedApplication("1.2.3");
    spec.pins.compiler = null;
    spec.installed.cli = null;
    writeApplication(app, spec);

    const diagnostics = runChecks(app, { cli: localCli("1.2.3") });
    expect(diagnostics.map((d) => [d.code, d.location])).toEqual([
      ["ONYX2005", { file: "package.json", line: 8, column: 3 }],
      ["ONYX2006", at(9)],
    ]);
    expect(diagnostics[0]?.fix).toBe(
      'Add "@onyx/compiler": "1.2.3" to devDependencies, then run bun install.',
    );
  });

  test("a CLI from outside the project at another version refuses to check and names the local CLI", () => {
    // The project is also broken, but the foreign CLI doesn't judge it.
    const spec = pinnedApplication("1.2.3");
    spec.pins.core = "^1.2.0";
    writeApplication(app, spec);

    const cli = globalCli("2.0.0");
    expect(runChecks(app, { cli })).toEqual([
      {
        code: "ONYX2007",
        severity: "error",
        title: 'This onyx 2.0.0 runs from outside the project, which pins "1.2.3"',
        location: CLI_PIN,
        declaration: '"@onyx/cli": "1.2.3"',
        path: ["fixture-application", "@onyx/cli"],
        versions: [
          { package: "@onyx/cli (running)", installed: "2.0.0", required: "1.2.3" },
          { package: "@onyx/cli", installed: "1.2.3", required: "1.2.3" },
        ],
        cause: `The running CLI is ${cli.manifestPath}, not the project's own CLI. It refuses to check, because only the CLI the project pins knows that version's rules.`,
        fix: "Run the project-local CLI from the project directory: bunx onyx check (or ./node_modules/.bin/onyx check). If @onyx/cli is not installed yet, run bun install first.",
      },
    ]);
  });

  test("a CLI from outside the project at the pinned version checks normally", () => {
    writeApplication(app, pinnedApplication("1.2.3"));
    expect(runChecks(app, { cli: globalCli("1.2.3") })).toEqual([]);
  });

  test("reports a missing manifest", () => {
    expect(runChecks(app, { cli: localCli("1.2.3") }).map((d) => d.code)).toEqual(["ONYX2000"]);
  });
});

describe("the check runner", () => {
  const later = (log: string[]): Check => ({
    name: "later",
    prerequisite: false,
    run: () => {
      log.push("later ran");
      return [];
    },
  });

  test("a failing toolchain check stops every later check", async () => {
    const { toolchainCheck } = await import("../packages/compiler/src/index.ts");
    const spec = pinnedApplication("1.2.3");
    spec.installed.cli = "1.2.4";
    writeApplication(app, spec);
    const log: string[] = [];

    const codes = runChecks(app, {
      cli: localCli("1.2.4"),
      checks: [toolchainCheck, later(log)],
    }).map((d) => d.code);
    expect(codes).toEqual(["ONYX2003"]);
    expect(log).toEqual([]);
  });

  test("a passing toolchain check lets later checks run", async () => {
    const { defaultChecks } = await import("../packages/compiler/src/index.ts");
    writeApplication(app, pinnedApplication("1.2.3"));
    const log: string[] = [];
    runChecks(app, { cli: localCli("1.2.3"), checks: [...defaultChecks, later(log)] });
    expect(log).toEqual(["later ran"]);
  });

  test("never re-pins or substitutes a version: a failed check leaves the Application untouched", () => {
    const spec = pinnedApplication("1.2.3");
    spec.pins.core = "^1.2.0";
    spec.installed.compiler = "1.2.2";
    writeApplication(app, spec);
    const snapshot = () => ({
      manifest: readFileSync(join(app, "package.json"), "utf8"),
      installed: readdirSync(join(app, "node_modules", "@onyx")).map((name) =>
        readFileSync(join(app, "node_modules", "@onyx", name, "package.json"), "utf8"),
      ),
      files: readdirSync(app).sort(),
    });
    const before = snapshot();
    expect(runChecks(app, { cli: localCli("1.2.3") }).length).toBeGreaterThan(0);
    expect(snapshot()).toEqual(before);
  });
});
