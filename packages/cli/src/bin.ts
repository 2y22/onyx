#!/usr/bin/env bun
import { join } from "node:path";
import { runChecks } from "@onyx/compiler";
import { diagnosticReport, renderDiagnostics } from "@onyx/core";
import manifest from "../package.json" with { type: "json" };

const USAGE = `onyx ${manifest.version}
Usage:
  onyx check [--json]   Validate the Application in the current directory.
  onyx --version`;

/** The running CLI, so the toolchain check can tell the project's own CLI from a foreign one. */
const runningCli = {
  version: manifest.version,
  manifestPath: join(import.meta.dir, "..", "package.json"),
};

function check(options: string[]): number {
  const unknown = options.find((o) => o !== "--json");
  if (unknown !== undefined) {
    console.error(`Unknown option "${unknown}".\n${USAGE}`);
    return 2;
  }
  const diagnostics = runChecks(process.cwd(), { cli: runningCli });
  const report = diagnosticReport("check", diagnostics);
  if (options.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else if (diagnostics.length === 0) {
    console.log("onyx check: no problems found.");
  } else {
    const errors = diagnostics.filter((d) => d.severity === "error").length;
    const warnings = diagnostics.length - errors;
    const counts = [
      ...(errors ? [`${errors} ${errors === 1 ? "error" : "errors"}`] : []),
      ...(warnings ? [`${warnings} ${warnings === 1 ? "warning" : "warnings"}`] : []),
    ];
    process.stderr.write(`${renderDiagnostics(diagnostics)}\nonyx check: ${counts.join(", ")}.\n`);
  }
  return report.ok ? 0 : 1;
}

const [command, ...rest] = process.argv.slice(2);
if (command === "--version" || command === "-v") {
  console.log(manifest.version);
} else if (command === "check") {
  process.exitCode = check(rest);
} else {
  console.error(USAGE);
  process.exitCode = 2;
}
