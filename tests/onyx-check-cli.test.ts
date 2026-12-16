import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { Diagnostic, DiagnosticReport } from "../packages/core/src/index.ts";
import { type ApplicationSpec, repoPackage, writeApplication } from "./fixture-application.ts";
import { contradiction, writeOnyxApplication } from "./fixture-tree.ts";
import { makeTempDir, removeDir } from "./fixture-workspace.ts";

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

describe("onyx check", () => {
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
    });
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
  const failing: Record<string, (spec: ApplicationSpec) => void> = {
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
        ...(v.path ? [`via ${v.path.join(" → ")}`] : []),
      ]),
      d.cause,
      d.fix,
    ];
  }

  /** Runs both outputs and asserts that every JSON fact appears in its human block. */
  function sameFacts(bin?: string): DiagnosticReport {
    const json = onyx(["check", "--json"], bin);
    const human = onyx(["check"], bin);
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
    return report;
  }

  test.each(Object.keys(failing))("carry the same facts for %s", (name) => {
    const spec = linkedApplication();
    failing[name]?.(spec);
    writeApplication(app, spec);
    sameFacts();
  });

  test("carry the same facts for contradictory transitive Core ranges: both paths, the installed Core and both ranges", () => {
    writeOnyxApplication(app, contradiction(repoVersion));
    // The repository's own CLI at the pinned version checks the Application normally (ADR-0007).
    const report = sameFacts(join(repoPackage("cli"), "src", "bin.ts"));
    expect(report.diagnostics).toMatchObject([
      {
        code: "ONYX2011",
        versions: [
          {
            package: "@onyx/core",
            installed: repoVersion,
            required: ">=1.4.0 <2.0.0",
            path: ["fixture-application", "@acme/a", "@acme/x"],
          },
          {
            package: "@onyx/core",
            installed: repoVersion,
            required: ">=2.0.0 <3.0.0",
            path: ["fixture-application", "@acme/b", "@acme/y"],
          },
        ],
      },
    ]);
  });
});
