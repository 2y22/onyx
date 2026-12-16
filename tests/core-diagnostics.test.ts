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
