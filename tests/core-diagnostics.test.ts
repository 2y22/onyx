import { expect, test } from "bun:test";
import {
  type Diagnostic,
  diagnosticReport,
  renderDiagnostics,
} from "../packages/core/src/index.ts";

const rangePin: Diagnostic = {
  code: "ONYX2001",
  severity: "error",
  title: "@onyx/core is pinned to a range, not an exact version",
  location: { file: "package.json", line: 6, column: 19 },
  declaration: '"@onyx/core": "^1.2.3"',
  path: ["fixture-application", "@onyx/core"],
  versions: [{ package: "@onyx/core", installed: "1.2.3", required: "an exact version" }],
  cause: "Core, the compiler and the CLI must share one exact version.",
  fix: 'Change the pin to "@onyx/core": "1.2.3".',
};

test("Core renders a diagnostic as human-readable text with every fact", () => {
  expect(renderDiagnostics([rangePin])).toBe(
    [
      "error ONYX2001 · @onyx/core is pinned to a range, not an exact version",
      "  at package.json:6:19",
      '  declared by "@onyx/core": "^1.2.3"',
      "  path fixture-application → @onyx/core",
      "  @onyx/core: installed 1.2.3, required an exact version",
      "  cause: Core, the compiler and the CLI must share one exact version.",
      '  fix: Change the pin to "@onyx/core": "1.2.3".',
      "",
    ].join("\n"),
  );
});

test("Core wraps diagnostics in a versioned machine-readable report", () => {
  const report = diagnosticReport("check", [rangePin]);
  expect(report).toEqual({
    schema: "onyx.diagnostics",
    schemaVersion: 1,
    command: "check",
    ok: false,
    diagnostics: [rangePin],
  });
  expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  expect(diagnosticReport("check", []).ok).toBe(true);
});

test("Core renders the dependency path a version fact belongs to, for diagnostics that span several", () => {
  const conflict: Diagnostic = {
    code: "ONYX2011",
    severity: "error",
    title: "a and b require Core ranges that no one Core satisfies",
    versions: [
      { package: "@onyx/core", installed: "1.5.0", required: ">=1.4.0 <2.0.0", path: ["app", "a"] },
      { package: "@onyx/core", installed: "1.5.0", required: ">=2.0.0 <3.0.0", path: ["app", "b"] },
    ],
    cause: "The ranges don't overlap.",
    fix: "Use releases whose ranges overlap.",
  };
  expect(renderDiagnostics([conflict])).toBe(
    [
      "error ONYX2011 · a and b require Core ranges that no one Core satisfies",
      "  @onyx/core: installed 1.5.0, required >=1.4.0 <2.0.0, via app → a",
      "  @onyx/core: installed 1.5.0, required >=2.0.0 <3.0.0, via app → b",
      "  cause: The ranges don't overlap.",
      "  fix: Use releases whose ranges overlap.",
      "",
    ].join("\n"),
  );
});
