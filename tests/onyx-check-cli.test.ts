import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Diagnostic, DiagnosticReport } from "../packages/core/src/index.ts";
import { type ApplicationSpec, repoPackage, writeApplication } from "./fixture-application.ts";
import { addPackages, contradiction, onyxPackage } from "./fixture-tree.ts";
import { makeTempDir, removeDir, writeJson } from "./fixture-workspace.ts";

const repoVersion: string = (await Bun.file(join(repoPackage("core"), "package.json")).json())
  .version;

let app: string;
beforeEach(() => {
  app = makeTempDir("onyx-cli-");
});
afterEach(() => removeDir(app));

/** The repository's three packages, linked into the fixture as its install, at their real version. */
function linkedApplication(): ApplicationSpec {
  return {
    pins: { core: repoVersion, compiler: repoVersion, cli: repoVersion },
    installed: { core: "repo", compiler: "repo", cli: "repo" },
  };
}

/** Runs `onyx <args>` with the Application as the working directory. */
function onyx(args: string[], bin = join(app, "node_modules", "@onyx", "cli", "src", "bin.ts")) {
  const result = Bun.spawnSync([process.execPath, "--no-install", bin, ...args], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

/** A hoisted layout in which pkg-a nests its own copy of Core next to the Application's. */
function nestDuplicateCore(app: string): void {
  const pkgA = join(app, "node_modules", "pkg-a");
  mkdirSync(join(pkgA, "node_modules", "@onyx", "core"), { recursive: true });
  writeJson(join(pkgA, "package.json"), {
    name: "pkg-a",
    version: "1.0.0",
    dependencies: { "@onyx/core": "0.0.1" },
  });
  writeJson(join(pkgA, "node_modules", "@onyx", "core", "package.json"), {
    name: "@onyx/core",
    version: "0.0.1",
  });
  const manifest = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
  manifest.dependencies["pkg-a"] = "1.0.0";
  writeJson(join(app, "package.json"), manifest);
}

describe("onyx check", () => {
  test("rejects a duplicate Core after the toolchain passes, in human and JSON output", () => {
    writeApplication(app, linkedApplication());
    nestDuplicateCore(app);

    const json = onyx(["check", "--json"]);
    expect(json.exitCode).toBe(1);
    const report: DiagnosticReport = JSON.parse(json.stdout);
    expect(report.diagnostics.map((d) => [d.code, d.dependencyPaths?.map((p) => p.path)])).toEqual([
      [
        "ONYX2008",
        [
          ["fixture-application", "@onyx/core"],
          ["fixture-application", "@onyx/compiler", "@onyx/core"],
          ["fixture-application", "@onyx/cli", "@onyx/core"],
          ["fixture-application", "@onyx/cli", "@onyx/compiler", "@onyx/core"],
          ["fixture-application", "pkg-a", "@onyx/core"],
        ],
      ],
    ]);
    const human = onyx(["check"]);
    expect(human.exitCode).toBe(1);
    expect(human.stderr).toContain(
      "  via fixture-application → pkg-a → @onyx/core: installed 0.0.1, required 0.0.1 at node_modules/pkg-a/node_modules/@onyx/core",
    );
  });

  test("passes with a successful exit code when all three are pinned and installed at one exact version", () => {
    writeApplication(app, linkedApplication());
    const human = onyx(["check"]);
    expect(human).toEqual({ exitCode: 0, stdout: "onyx check: no problems found.\n", stderr: "" });

    const json = onyx(["check", "--json"]);
    expect(json.exitCode).toBe(0);
    expect(JSON.parse(json.stdout)).toEqual({
      schema: "onyx.diagnostics",
      schemaVersion: 1,
      command: "check",
      ok: true,
      diagnostics: [],
      compatibility: { bun: Bun.version, relationships: [] },
    });
  });

  test("lists every relationship's verdict, its source or its gap, in human and JSON output", () => {
    writeApplication(app, linkedApplication());
    const range = `>=${repoVersion} <99.0.0`;
    addPackages(
      app,
      { "@acme/persistence": "1.0.0", "@acme/jobs": "1.0.0" },
      {
        "node_modules/@acme/persistence": onyxPackage("@acme/persistence", range),
        "node_modules/@acme/jobs": onyxPackage("@acme/jobs", range),
      },
    );
    writeJson(join(app, "node_modules/@acme/persistence/onyx-evidence.json"), {
      schema: "onyx.evidence",
      schemaVersion: 1,
      records: [
        {
          package: "@acme/persistence",
          version: "1.0.0",
          core: repoVersion,
          compiler: repoVersion,
          cli: repoVersion,
          bun: Bun.version,
          outcome: "passed",
          source: "author-reported",
          run: "https://ci.example/acme/7",
        },
      ],
    });
    const gap = `no evidence records @acme/jobs 1.0.0 with Core ${repoVersion}, compiler ${repoVersion}, CLI ${repoVersion} on Bun ${Bun.version}`;

    const human = onyx(["check"]);
    expect(human).toEqual({
      exitCode: 0,
      stdout: [
        `Compatibility on Bun ${Bun.version}:`,
        `  tested    @acme/persistence 1.0.0 → @onyx/core ${repoVersion} (required ${range})`,
        "    author-reported, not Onyx verification: https://ci.example/acme/7 in node_modules/@acme/persistence/onyx-evidence.json",
        `  untested  @acme/jobs 1.0.0 → @onyx/core ${repoVersion} (required ${range})`,
        `    gap: ${gap}`,
        "onyx check: no problems found; 1 relationship tested, 1 untested.",
        "",
      ].join("\n"),
      stderr: "",
    });

    const json = onyx(["check", "--json"]);
    expect(json.exitCode).toBe(0);
    const report = JSON.parse(json.stdout);
    expect(report.ok).toBe(true);
    expect(report.compatibility.relationships).toEqual([
      {
        package: "@acme/persistence",
        version: "1.0.0",
        dependency: "@onyx/core",
        installed: repoVersion,
        required: range,
        path: ["fixture-application", "@acme/persistence"],
        verdict: "tested",
        evidence: [
          {
            source: "author-reported",
            run: "https://ci.example/acme/7",
            file: "node_modules/@acme/persistence/onyx-evidence.json",
          },
        ],
      },
      {
        package: "@acme/jobs",
        version: "1.0.0",
        dependency: "@onyx/core",
        installed: repoVersion,
        required: range,
        path: ["fixture-application", "@acme/jobs"],
        verdict: "untested",
        gap,
      },
    ]);
  });

  test("exits unsuccessfully on a range pin, naming the package, versions, manifest location and fix", () => {
    const spec = linkedApplication();
    spec.pins.core = `^${repoVersion}`;
    writeApplication(app, spec);

    const { exitCode, stdout, stderr } = onyx(["check"]);
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe(
      [
        `error ONYX2001 · @onyx/core is pinned to "^${repoVersion}", not an exact version`,
        "  at package.json:6:5",
        `  declared by "@onyx/core": "^${repoVersion}"`,
        "  path fixture-application → @onyx/core",
        `  @onyx/core: installed ${repoVersion}, required an exact version`,
        "  cause: Core, the compiler and the CLI must share one exact version, so a range, tag or other specifier is never accepted.",
        `  fix: Change the pin to "@onyx/core": "${repoVersion}", then run bun install.`,
        "",
        "onyx check: 1 error.",
        "",
      ].join("\n"),
    );
  });

  test("a foreign CLI at another version refuses to check and explains how to run the local one", () => {
    writeApplication(app, {
      pins: { core: "9.9.9", compiler: "9.9.9", cli: "9.9.9" },
      installed: { core: "9.9.9", compiler: "9.9.9", cli: "9.9.9" },
    });
    const { exitCode, stderr } = onyx(["check"], join(repoPackage("cli"), "src", "bin.ts"));
    expect(exitCode).toBe(1);
    expect(stderr).toContain(
      `error ONYX2007 · This onyx ${repoVersion} runs from outside the project, which pins "9.9.9"`,
    );
    expect(stderr).toContain(
      "fix: Run the project-local CLI from the project directory: bunx onyx check",
    );
  });

  test("rejects an unknown option instead of ignoring it", () => {
    writeApplication(app, linkedApplication());
    const { exitCode, stderr } = onyx(["check", "--fix"]);
    expect(exitCode).toBe(2);
    expect(stderr).toContain('Unknown option "--fix"');
  });
});

describe("--json and human output", () => {
  // An entry changes the spec, and may return a step that changes the written Application.
  const failing: Record<string, (spec: ApplicationSpec) => ((app: string) => void) | undefined> = {
    "a range pin": (s) => {
      s.pins.compiler = `~${repoVersion}`;
    },
    "pins that disagree": (s) => {
      s.pins.cli = "9.9.9";
    },
    "stale tools": (s) => {
      s.installed.compiler = "0.0.0-stale";
    },
    "pins that disagree with the install": (s) => {
      s.pins = { core: "9.9.9", compiler: "9.9.9", cli: "9.9.9" };
    },
    "a missing pin and a missing install": (s) => {
      s.pins.compiler = null;
      s.installed.core = null;
    },
    "a duplicate Core": () => nestDuplicateCore,
    "contradictory transitive Core ranges": () => (dir) => {
      const { dependencies, installed } = contradiction();
      addPackages(dir, dependencies ?? {}, installed ?? {});
    },
  };

  /** Every fact of one JSON diagnostic, as the human output must spell it. */
  function facts(d: Diagnostic): string[] {
    return [
      `${d.severity} ${d.code} · ${d.title}`,
      ...(d.location ? [`${d.location.file}:${d.location.line}:${d.location.column}`] : []),
      ...(d.declaration ? [d.declaration] : []),
      ...(d.path ? [d.path.join(" → ")] : []),
      ...(d.versions ?? []).flatMap((v) => [
        v.package,
        ...(v.installed ? [`installed ${v.installed}`] : ["not installed"]),
        ...(v.required ? [`required ${v.required}`] : []),
      ]),
      ...(d.dependencyPaths ?? []).flatMap((p) => [
        p.path.join(" → "),
        ...(p.installed ? [`installed ${p.installed}`] : ["not installed"]),
        ...(p.required ? [`required ${p.required}`] : []),
        ...(p.directory ? [p.directory] : []),
      ]),
      d.cause,
      d.fix,
    ];
  }

  test.each(Object.keys(failing))("carry the same facts for %s", (name) => {
    const spec = linkedApplication();
    const after = failing[name]?.(spec);
    writeApplication(app, spec);
    after?.(app);

    const json = onyx(["check", "--json"]);
    const human = onyx(["check"]);
    expect(json.exitCode).toBe(1);
    expect(human.exitCode).toBe(1);
    const report: DiagnosticReport = JSON.parse(json.stdout);
    expect(report).toMatchObject({ schema: "onyx.diagnostics", schemaVersion: 1, ok: false });
    expect(report.diagnostics.length).toBeGreaterThan(0);

    const blocks = human.stderr.split(/\n(?=error |warning |onyx check:)/);
    expect(blocks.length).toBe(report.diagnostics.length + 1);
    report.diagnostics.forEach((d, i) => {
      expect(d.code).toMatch(/^ONYX\d{4}$/);
      for (const fact of facts(d)) expect(blocks[i]).toContain(fact);
    });
  });
});
