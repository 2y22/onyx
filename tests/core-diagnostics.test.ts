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

test("Core renders every dependency path of a diagnostic with its version and location", () => {
  const duplicate: Diagnostic = {
    code: "ONYX9999",
    severity: "error",
    title: "Two copies",
    dependencyPaths: [
      {
        path: ["fixture-application", "@onyx/core"],
        installed: "2.0.0",
        directory: "node_modules/@onyx/core",
      },
      {
        path: ["fixture-application", "pkg-a", "@onyx/core"],
        installed: "1.5.0",
        required: "1.5.0",
        directory: "node_modules/pkg-a/node_modules/@onyx/core",
      },
    ],
    cause: "Because.",
    fix: "Do this.",
  };
  expect(renderDiagnostics([duplicate])).toBe(
    [
      "error ONYX9999 · Two copies",
      "  via fixture-application → @onyx/core: installed 2.0.0 at node_modules/@onyx/core",
      "  via fixture-application → pkg-a → @onyx/core: installed 1.5.0, required 1.5.0 at node_modules/pkg-a/node_modules/@onyx/core",
      "  cause: Because.",
      "  fix: Do this.",
      "",
    ].join("\n"),
  );
  expect(diagnosticReport("check", [duplicate]).diagnostics[0]).toEqual(duplicate);
});
