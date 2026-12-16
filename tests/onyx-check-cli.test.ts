import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Diagnostic, DiagnosticReport } from "../packages/core/src/index.ts";
import { type ApplicationSpec, repoPackage, writeApplication } from "./fixture-application.ts";
import {
  type FixtureRegistry,
  onyxRelease,
  registryEnv,
  startFixtureRegistry,
} from "./fixture-registry.ts";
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
        "  choices unavailable: Upgrade choices couldn't be computed. The package registry at http://127.0.0.1:9/ could not be read: ECONNREFUSED: Unable to connect. Is the computer able to access the url?",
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
      ...(d.choices?.status === "unavailable"
        ? [d.choices.reason]
        : (d.choices?.choices ?? []).flatMap((c) => [
            c.title,
            ...c.changes.map(
              (p) => `${p.package} ${p.from ?? "not installed"} → ${p.to ?? "removed"}`,
            ),
          ])),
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

async function onyxAsync(args: string[], env: Record<string, string>) {
  const bin = join(app, "node_modules", "@onyx", "cli", "src", "bin.ts");
  const proc = Bun.spawn([process.execPath, "--no-install", bin, ...args], {
    cwd: app,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    proc.stdout.text(),
    proc.stderr.text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

test("rejects a third-party patch that narrowed its Core Range even when installed Core fits", async () => {
  writeApplication(app, linkedApplication());
  const name = "@acme/widget";
  const previous = "<100.0.0";
  const current = "<99.0.0";
  const registry = startFixtureRegistry([
    onyxRelease(name, "1.1.0", previous),
    onyxRelease(name, "1.1.1", current),
  ]);
  try {
    addPackages(
      app,
      { "@acme/a": "1.0.0" },
      {
        "node_modules/@acme/a": { name: "@acme/a", dependencies: { [name]: "1.1.1" } },
        "node_modules/@acme/widget": onyxPackage(name, current, { version: "1.1.1" }),
      },
    );
    const json = await onyxAsync(["check", "--json"], registryEnv(registry));
    expect(json.exitCode).toBe(1);
    const report = JSON.parse(json.stdout);
    expect(report.diagnostics).toMatchObject([
      {
        code: "ONYX2017",
        severity: "error",
        location: { file: "node_modules/@acme/widget/package.json" },
        path: ["fixture-application", "@acme/a", name],
        declaration: '"@onyx/core": "<99.0.0"',
        versions: [{ package: name, installed: "1.1.1" }],
      },
    ]);
    expect(report.compatibility.relationships).toMatchObject([
      { package: name, verdict: "conflict", codes: ["ONYX2017"] },
    ]);
    const human = await onyxAsync(["check"], registryEnv(registry));
    for (const fact of [`${name} 1.1.0`, `${name} 1.1.1`, previous, current]) {
      expect(human.stderr).toContain(fact);
      expect(JSON.stringify(report.diagnostics)).toContain(fact);
    }
  } finally {
    registry.stop();
  }
});

describe("onyx check upgrade choices", () => {
  let registry: FixtureRegistry;
  beforeEach(() => {
    registry = startFixtureRegistry([
      { name: "@acme/a", version: "1.0.0", dependencies: { "@acme/x": "1.0.0" } },
      { name: "@acme/b", version: "1.0.0", dependencies: { "@acme/y": "^1.0.0" } },
      { name: "@acme/b", version: "1.1.0", dependencies: { "@acme/y": "^1.1.0" } },
      onyxRelease("@acme/x", "1.0.0", `>=${repoVersion} <99.0.0`),
      onyxRelease("@acme/y", "1.0.0", ">=99.0.0 <100.0.0"),
      onyxRelease("@acme/y", "1.1.0", `>=${repoVersion} <100.0.0`),
    ]);
    writeApplication(app, linkedApplication());
    addPackages(
      app,
      { "@acme/a": "1.0.0", "@acme/b": "1.0.0" },
      {
        "node_modules/@acme/a": { name: "@acme/a", dependencies: { "@acme/x": "1.0.0" } },
        "node_modules/@acme/b": { name: "@acme/b", dependencies: { "@acme/y": "1.0.0" } },
        "node_modules/@acme/x": onyxPackage("@acme/x", `>=${repoVersion} <99.0.0`),
        "node_modules/@acme/y": onyxPackage("@acme/y", ">=99.0.0 <100.0.0"),
      },
    );
  });
  afterEach(() => registry.stop());
  test("reads choices from the configured registry, in JSON and human output", async () => {
    const json = await onyxAsync(["check", "--json"], registryEnv(registry));
    expect(json.exitCode).toBe(1);
    const report: DiagnosticReport = JSON.parse(json.stdout);
    expect(report.diagnostics.map((d) => [d.code, d.choices])).toEqual([
      [
        "ONYX2012",
        {
          status: "computed",
          choices: [
            {
              kind: "individual",
              older: false,
              title: `Update @acme/b to 1.1.0, which works with the installed Core ${repoVersion}`,
              changes: [{ package: "@acme/b", from: "1.0.0", to: "1.1.0" }],
            },
          ],
        },
      ],
    ]);
    const human = await onyxAsync(["check"], registryEnv(registry));
    expect(human.stderr).toContain(
      `  choice (individual): Update @acme/b to 1.1.0, which works with the installed Core ${repoVersion} [@acme/b 1.0.0 → 1.1.0]`,
    );
  });

  test("with the registry unreachable, the verdict and exit code are unchanged and the choices are unavailable", async () => {
    const reachable = JSON.parse(
      (await onyxAsync(["check", "--json"], registryEnv(registry))).stdout,
    );
    const url = registry.url;
    registry.stop();
    const json = await onyxAsync(["check", "--json"], registryEnv({ url }));
    expect(json.exitCode).toBe(1);
    const report: DiagnosticReport = JSON.parse(json.stdout);
    const withoutChoices = (r: DiagnosticReport) => ({
      ...r,
      diagnostics: r.diagnostics.map(({ choices, ...d }) => d),
    });
    expect(withoutChoices(report)).toEqual(withoutChoices(reachable));
    expect(report.diagnostics[0]?.choices).toEqual({
      status: "unavailable",
      reason: expect.stringContaining(`The package registry at ${url} could not be read`),
    });
    const human = await onyxAsync(["check"], registryEnv({ url }));
    expect(human.exitCode).toBe(1);
    expect(human.stderr).toContain("  choices unavailable: Upgrade choices couldn't be computed.");
  });
});

function snapshotApplication(
  installed: string | undefined,
  packages: Record<string, string>,
  bun = Bun.version,
) {
  const spec = linkedApplication();
  spec.installed.compiler = repoVersion;
  writeApplication(app, spec);
  if (installed)
    addPackages(
      app,
      { "@onyx/jobs": installed },
      {
        "node_modules/@onyx/jobs": onyxPackage("@onyx/jobs", ">=0.0.0 <10.0.0", {
          version: installed,
        }),
      },
    );
  writeJson(join(app, "node_modules/@onyx/compiler/onyx-evidence.json"), {
    schema: "onyx.evidence",
    schemaVersion: 1,
    records: [],
    snapshot: {
      core: repoVersion,
      compiler: repoVersion,
      cli: repoVersion,
      bun,
      run: "ci/261",
      packages,
    },
  });
}

test("onyx check names the Ecosystem Snapshot tested together, even for Core alone", () => {
  snapshotApplication(undefined, {});
  expect(JSON.parse(onyx(["check", "--json"]).stdout).compatibility.snapshot).toMatchObject({
    release: repoVersion,
    run: "ci/261",
    testedTogether: true,
    outside: [],
  });
  expect(onyx(["check"]).stdout).toContain(`tested together in Ecosystem Snapshot ${repoVersion}`);
});

test("the exact Ecosystem Snapshot supplies Onyx verification for its relationships", () => {
  snapshotApplication("2.0.0", { "@onyx/jobs": "2.0.0" });
  expect(JSON.parse(onyx(["check", "--json"]).stdout)).toMatchObject({
    ok: true,
    compatibility: {
      snapshot: { testedTogether: true },
      relationships: [
        {
          package: "@onyx/jobs",
          verdict: "tested",
          evidence: [{ source: "onyx-verification", run: "ci/261" }],
        },
      ],
    },
  });
});

async function addJobsMatrixRecord(version: string) {
  const path = join(app, "node_modules/@onyx/compiler/onyx-evidence.json");
  const evidence = await Bun.file(path).json();
  evidence.records.push({
    package: "@onyx/jobs",
    version,
    core: repoVersion,
    compiler: repoVersion,
    cli: repoVersion,
    bun: Bun.version,
    run: "matrix/260",
    source: "onyx-verification",
    outcome: "passed",
  });
  writeJson(path, evidence);
}

test("a package outside the Ecosystem Snapshot falls back to untested or the matrix", async () => {
  snapshotApplication("2.1.0", { "@onyx/jobs": "2.0.0" });
  const check = () => JSON.parse(onyx(["check", "--json"]).stdout).compatibility;
  expect(check()).toMatchObject({
    snapshot: {
      testedTogether: false,
      outside: [{ package: "@onyx/jobs", expected: "2.0.0", installed: "2.1.0" }],
    },
    relationships: [{ verdict: "untested" }],
  });
  expect(onyx(["check"]).stdout).toContain(
    `@onyx/jobs 2.1.0 outside Ecosystem Snapshot ${repoVersion}`,
  );
  await addJobsMatrixRecord("2.1.0");
  expect(check().relationships).toMatchObject([
    { verdict: "tested", evidence: [{ run: "matrix/260" }] },
  ]);
});

test("Bun, missing packages and extra packages all count against an exact match", () => {
  snapshotApplication("2.0.0", { "@onyx/other": "1.0.0" }, "1.0.0");
  expect(JSON.parse(onyx(["check", "--json"]).stdout).compatibility.snapshot).toMatchObject({
    testedTogether: false,
    outside: [
      { package: "Bun", installed: Bun.version, expected: "1.0.0" },
      { package: "@onyx/jobs", installed: "2.0.0" },
      { package: "@onyx/other", expected: "1.0.0" },
    ],
  });
});

test("a malformed Ecosystem Snapshot warns without suppressing valid matrix evidence", async () => {
  snapshotApplication("2.0.0", { "@onyx/jobs": "2.x" });
  await addJobsMatrixRecord("2.0.0");
  const report = JSON.parse(onyx(["check", "--json"]).stdout);
  expect(report.compatibility.snapshot).toBeUndefined();
  expect(report.compatibility.relationships).toMatchObject([{ verdict: "tested" }]);
  expect(report.diagnostics).toMatchObject([
    { code: "ONYX2016", cause: expect.stringContaining("Ecosystem Snapshot") },
  ]);
});
