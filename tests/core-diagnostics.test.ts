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

test("Core renders upgrade choices, or why they are unavailable, after the fix", () => {
  const withChoices: Diagnostic = {
    ...rangePin,
    choices: {
      status: "computed",
      choices: [
        {
          kind: "individual",
          older: false,
          title: "Update @acme/b to 1.1.0, which works with the installed Core 1.5.0",
          changes: [{ package: "@acme/b", from: "1.0.0", to: "1.1.0" }],
        },
        {
          kind: "individual",
          older: true,
          title: "Add @acme/queue 1.0.0, which works with the installed Core 1.5.0",
          changes: [{ package: "@acme/queue", to: "1.0.0" }],
        },
        {
          kind: "replace",
          older: false,
          title: "Replace or remove @acme/a",
          changes: [{ package: "@acme/a", from: "1.0.0" }],
        },
      ],
    },
  };
  expect(renderDiagnostics([withChoices]).split("\n").slice(-5)).toEqual([
    '  fix: Change the pin to "@onyx/core": "1.2.3".',
    "  choice (individual): Update @acme/b to 1.1.0, which works with the installed Core 1.5.0 [@acme/b 1.0.0 → 1.1.0]",
    "  choice (individual, older release): Add @acme/queue 1.0.0, which works with the installed Core 1.5.0 [@acme/queue not installed → 1.0.0]",
    "  choice (replace): Replace or remove @acme/a [@acme/a 1.0.0 → removed]",
    "",
  ]);
  const unavailable: Diagnostic = {
    ...rangePin,
    choices: { status: "unavailable", reason: "The registry could not be read." },
  };
  expect(renderDiagnostics([unavailable]).split("\n").slice(-2)).toEqual([
    "  choices unavailable: The registry could not be read.",
    "",
  ]);
  const none: Diagnostic = { ...rangePin, choices: { status: "computed", choices: [] } };
  expect(renderDiagnostics([none]).split("\n").slice(-2)).toEqual([
    "  choices: no published release resolves this",
    "",
  ]);
});
