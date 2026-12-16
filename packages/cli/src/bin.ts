#!/usr/bin/env bun
import { join } from "node:path";
import {
  checkWithChoices,
  readRegistryConfig,
  registryReleases,
  renderCompatibility,
  summarizeCompatibility,
} from "@onyx/compiler";
import { diagnosticReport, renderDiagnostics } from "@onyx/core";
import manifest from "../package.json" with { type: "json" };
import { conformance } from "./conformance.ts";
import { scaffold } from "./starter.ts";

const USAGE = `onyx ${manifest.version}
Usage:
  onyx check [--json]   Validate the Application in the current directory.
  onyx conformance [--candidates] [--run <id>] [--json]
  onyx new <directory> [--release <version>] [--prerelease <package>] [--json]
  onyx --version`;

/** The running CLI, so the toolchain check can tell the project's own CLI from a foreign one. */
const runningCli = {
  version: manifest.version,
  manifestPath: join(import.meta.dir, "..", "package.json"),
};

async function check(options: string[]): Promise<number> {
  const unknown = options.find((o) => o !== "--json");
  if (unknown !== undefined) {
    console.error(`Unknown option "${unknown}".\n${USAGE}`);
    return 2;
  }
  const projectDir = process.cwd();
  const { diagnostics, compatibility } = await checkWithChoices(projectDir, {
    cli: runningCli,
    releases: registryReleases(readRegistryConfig(projectDir)),
  });
  // The verdicts join the diagnostic report as an optional field, so its schemaVersion holds.
  const report = {
    ...diagnosticReport("check", diagnostics),
    ...(compatibility && { compatibility }),
  };
  if (options.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  }
  if (compatibility?.snapshot || compatibility?.relationships.length)
    process.stdout.write(renderCompatibility(compatibility));
  const verdicts = compatibility ? summarizeCompatibility(compatibility) : "";
  if (diagnostics.length === 0) {
    console.log(`onyx check: no problems found${verdicts ? `; ${verdicts}` : ""}.`);
  } else {
    const errors = diagnostics.filter((d) => d.severity === "error").length;
    const warnings = diagnostics.length - errors;
    const counts = [
      ...(errors ? [`${errors} ${errors === 1 ? "error" : "errors"}`] : []),
      ...(warnings ? [`${warnings} ${warnings === 1 ? "warning" : "warnings"}`] : []),
    ];
    process.stderr.write(
      `${renderDiagnostics(diagnostics)}\nonyx check: ${[counts.join(", "), verdicts].filter(Boolean).join("; ")}.\n`,
    );
  }
  return report.ok ? 0 : 1;
}

const [command, ...rest] = process.argv.slice(2);
if (command === "--version" || command === "-v") {
  console.log(manifest.version);
} else if (command === "conformance") {
  process.exitCode = await conformance(rest);
} else if (command === "new") {
  process.exitCode = await scaffold(rest);
  if (process.exitCode === 2) console.error(USAGE);
} else if (command === "check") {
  process.exitCode = await check(rest);
} else {
  console.error(USAGE);
  process.exitCode = 2;
}
