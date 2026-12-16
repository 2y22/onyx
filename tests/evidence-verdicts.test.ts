import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { checkApplication, EVIDENCE_FILE, parseEvidence } from "../packages/compiler/src/index.ts";
import { contradiction, onyxPackage, writeOnyxApplication } from "./fixture-tree.ts";
import { makeTempDir, removeDir, writeJson } from "./fixture-workspace.ts";

let app: string;
beforeEach(() => {
  app = makeTempDir("onyx-evidence-");
});
afterEach(() => removeDir(app));

const check = () =>
  checkApplication(app, {
    cli: { version: "1.5.0", manifestPath: join(app, "node_modules/@onyx/cli/package.json") },
  });

const COMPILER_EVIDENCE = "node_modules/@onyx/compiler/onyx-evidence.json";

/** Writes an evidence file, in format version 1, at `file` relative to the Application. */
function writeEvidence(file: string, records: Record<string, unknown>[]): void {
  writeJson(join(app, file), { schema: "onyx.evidence", schemaVersion: 1, records });
}

/** A passing Onyx-verified record for `pkg` on Core, compiler and CLI 1.5.0 and the running Bun. */
function record(pkg: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    package: pkg,
    version: "1.0.0",
    core: "1.5.0",
    compiler: "1.5.0",
    cli: "1.5.0",
    bun: Bun.version,
    outcome: "passed",
    source: "onyx-verification",
    run: "release-matrix/42",
    ...extra,
  };
}

/** Application → @acme/persistence (Core >=1.4.0 <2.0.0) on Core 1.5.0. */
function persistenceApplication(): void {
  writeOnyxApplication(app, {
    core: "1.5.0",
    dependencies: { "@acme/persistence": "1.0.0" },
    installed: {
      "node_modules/@acme/persistence": onyxPackage("@acme/persistence", ">=1.4.0 <2.0.0"),
    },
  });
}

describe("evidence verdicts", () => {
  test("a combination present in the evidence is tested, naming its source", () => {
    persistenceApplication();
    writeEvidence(COMPILER_EVIDENCE, [record("@acme/persistence")]);
    expect(check()).toEqual({
      diagnostics: [],
      compatibility: {
        bun: Bun.version,
        relationships: [
          {
            package: "@acme/persistence",
            version: "1.0.0",
            dependency: "@onyx/core",
            installed: "1.5.0",
            required: ">=1.4.0 <2.0.0",
            path: ["fixture-application", "@acme/persistence"],
            verdict: "tested",
            evidence: [
              { source: "onyx-verification", run: "release-matrix/42", file: COMPILER_EVIDENCE },
            ],
          },
        ],
      },
    });
  });

  test("a satisfiable combination with no evidence passes and discloses its gap", () => {
    persistenceApplication();
    const result = check();
    expect(result.diagnostics).toEqual([]);
    expect(result.compatibility?.relationships).toEqual([
      {
        package: "@acme/persistence",
        version: "1.0.0",
        dependency: "@onyx/core",
        installed: "1.5.0",
        required: ">=1.4.0 <2.0.0",
        path: ["fixture-application", "@acme/persistence"],
        verdict: "untested",
        gap: `no evidence records @acme/persistence 1.0.0 with Core 1.5.0, compiler 1.5.0, CLI 1.5.0 on Bun ${Bun.version}`,
      },
    ]);
  });

  test("contradictory transitive ranges fail as conflicts, whatever the evidence says", () => {
    writeOnyxApplication(app, contradiction("1.5.0"));
    writeEvidence(COMPILER_EVIDENCE, [record("@acme/x"), record("@acme/y")]);
    const result = check();
    expect(result.diagnostics.map((d) => [d.code, d.severity])).toEqual([["ONYX2012", "error"]]);
    expect(result.compatibility?.relationships.map((r) => [r.package, r.verdict, r.codes])).toEqual(
      [
        ["@acme/x", "conflict", ["ONYX2012"]],
        ["@acme/y", "conflict", ["ONYX2012"]],
      ],
    );
  });

  test("an author-reported result is labelled author-reported, never Onyx verification", () => {
    persistenceApplication();
    writeEvidence("node_modules/@acme/persistence/onyx-evidence.json", [
      record("@acme/persistence", { source: "author-reported", run: "acme-ci/7" }),
    ]);
    const [rel] = check().compatibility?.relationships ?? [];
    expect(rel?.verdict).toBe("tested");
    expect(rel?.evidence).toEqual([
      {
        source: "author-reported",
        run: "acme-ci/7",
        file: "node_modules/@acme/persistence/onyx-evidence.json",
      },
    ]);
  });

  test("a package's own evidence can't claim Onyx verification, and a warning says it was set aside", () => {
    persistenceApplication();
    writeEvidence("node_modules/@acme/persistence/onyx-evidence.json", [
      record("@acme/persistence"),
    ]);
    const result = check();
    expect(result.compatibility?.relationships.map((r) => r.verdict)).toEqual(["untested"]);
    expect(result.diagnostics.map((d) => [d.code, d.severity, d.location?.file])).toEqual([
      ["ONYX2016", "warning", "node_modules/@acme/persistence/onyx-evidence.json"],
    ]);
  });

  test("with all evidence removed, tested verdicts become untested and nothing fails", () => {
    writeOnyxApplication(app, {
      core: "1.5.0",
      dependencies: { "@acme/persistence": "1.0.0" },
      installed: {
        "node_modules/@acme/persistence": onyxPackage("@acme/persistence", ">=1.4.0 <2.0.0", {
          peerDependencies: { "@acme/sql": "^1.2.0" },
        }),
        "node_modules/@acme/sql": onyxPackage("@acme/sql", "1.x", { version: "1.2.0" }),
      },
    });
    writeEvidence(COMPILER_EVIDENCE, [
      record("@acme/persistence", { dependencies: { "@acme/sql": "1.2.0" } }),
      record("@acme/sql", { version: "1.2.0" }),
    ]);
    const before = check();
    expect(
      before.compatibility?.relationships.map((r) => [r.package, r.dependency, r.verdict]),
    ).toEqual([
      ["@acme/persistence", "@onyx/core", "tested"],
      ["@acme/persistence", "@acme/sql", "tested"],
      ["@acme/sql", "@onyx/core", "tested"],
    ]);
    removeDir(join(app, COMPILER_EVIDENCE));
    const after = check();
    expect(after.diagnostics).toEqual([]);
    expect(after.compatibility?.relationships.map((r) => r.verdict)).toEqual([
      "untested",
      "untested",
      "untested",
    ]);
  });

  test("a required Onyx dependency at a version other than the evidence's leaves the combination untested", () => {
    writeOnyxApplication(app, {
      core: "1.5.0",
      dependencies: { "@acme/persistence": "1.0.0" },
      installed: {
        "node_modules/@acme/persistence": onyxPackage("@acme/persistence", ">=1.4.0 <2.0.0", {
          peerDependencies: { "@acme/sql": "^1.2.0" },
        }),
        "node_modules/@acme/sql": onyxPackage("@acme/sql", "1.x", { version: "1.3.0" }),
      },
    });
    writeEvidence(COMPILER_EVIDENCE, [
      record("@acme/persistence", { dependencies: { "@acme/sql": "1.2.0" } }),
    ]);
    const [core, sql] = check().compatibility?.relationships ?? [];
    expect([core?.verdict, sql?.verdict]).toEqual(["untested", "untested"]);
    expect(sql?.gap).toBe(
      `no evidence records @acme/persistence 1.0.0 with Core 1.5.0, compiler 1.5.0, CLI 1.5.0, @acme/sql 1.3.0 on Bun ${Bun.version}`,
    );
  });

  test("a recorded failing outcome is disclosed and not reported as tested", () => {
    persistenceApplication();
    writeEvidence(COMPILER_EVIDENCE, [
      record("@acme/persistence"),
      record("@acme/persistence", { outcome: "failed", run: "release-matrix/43" }),
    ]);
    const result = check();
    expect(result.diagnostics).toEqual([]);
    const [rel] = result.compatibility?.relationships ?? [];
    expect(rel?.verdict).toBe("untested");
    expect(rel?.evidence).toBeUndefined();
    expect(rel?.recordedFailures).toEqual([
      { source: "onyx-verification", run: "release-matrix/43", file: COMPILER_EVIDENCE },
    ]);
  });

  test("evidence from another Bun makes the combination untested, not failed", () => {
    persistenceApplication();
    writeEvidence(COMPILER_EVIDENCE, [
      record("@acme/persistence", { bun: "1.3.0" }),
      record("@acme/persistence", { bun: "1.3.0", outcome: "failed" }),
    ]);
    const result = check();
    expect(result.diagnostics).toEqual([]);
    const [rel] = result.compatibility?.relationships ?? [];
    expect(rel?.verdict).toBe("untested");
    expect(rel?.recordedFailures).toBeUndefined();
    expect(rel?.gap).toBe(
      `@acme/persistence 1.0.0 with Core 1.5.0, compiler 1.5.0, CLI 1.5.0 on Bun ${Bun.version} was tested only on Bun 1.3.0, not on the running Bun ${Bun.version}`,
    );
  });

  test("an unreadable evidence file warns, counts as no evidence and never fails", () => {
    persistenceApplication();
    writeJson(join(app, COMPILER_EVIDENCE), {
      schema: "onyx.evidence",
      schemaVersion: 2,
      records: [],
    });
    const result = check();
    expect(result.diagnostics.map((d) => [d.code, d.severity])).toEqual([["ONYX2016", "warning"]]);
    expect(result.diagnostics[0]?.cause).toContain("schemaVersion 2");
    expect(result.compatibility?.relationships.map((r) => r.verdict)).toEqual(["untested"]);
  });

  test("a failed toolchain validates no relationship, so there are no verdicts", () => {
    persistenceApplication();
    const result = checkApplication(app, {
      cli: { version: "9.9.9", manifestPath: "/elsewhere/cli/package.json" },
    });
    expect(result.diagnostics.map((d) => d.code)).toEqual(["ONYX2007"]);
    expect(result.compatibility).toBeUndefined();
  });

  test("a package's own evidence about another package is set aside", () => {
    persistenceApplication();
    writeEvidence("node_modules/@acme/persistence/onyx-evidence.json", [
      record("@acme/persistence", { source: "author-reported" }),
      record("@acme/other", { source: "author-reported" }),
    ]);
    const result = check();
    expect(result.compatibility?.relationships.map((r) => r.verdict)).toEqual(["tested"]);
    expect(result.diagnostics.map((d) => d.code)).toEqual(["ONYX2016"]);
    expect(result.diagnostics[0]?.cause).toContain("other than @acme/persistence");
  });
});

describe("evidence format", () => {
  const compiler = join(import.meta.dir, "..", "packages", "compiler");

  test("the compiler ships its evidence file, in the current format", async () => {
    const manifest = await Bun.file(join(compiler, "package.json")).json();
    expect(manifest.files).toContain(EVIDENCE_FILE);
    const parsed = parseEvidence(await Bun.file(join(compiler, EVIDENCE_FILE)).json());
    expect(parsed).toMatchObject({ invalid: 0 });
  });

  test("docs/evidence.md documents every record field", async () => {
    const doc = await Bun.file(join(import.meta.dir, "..", "docs", "evidence.md")).text();
    for (const field of Object.keys(record("@acme/persistence", { dependencies: {} })))
      expect(doc).toContain(`| \`${field}\``);
  });
});
