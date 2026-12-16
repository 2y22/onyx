#!/usr/bin/env bun
import { join } from "node:path";
import {
  checkWithChoices,
  readRegistryConfig,
  registryReleases,
  renderCompatibility,
  summarizeCompatibility,
  upgrade,
} from "@onyx/compiler";
import { diagnosticReport, renderDiagnostics } from "@onyx/core";
import manifest from "../package.json" with { type: "json" };
import { conformance } from "./conformance.ts";
import { scaffold } from "./starter.ts";

const USAGE = `onyx ${manifest.version}
Usage:
  onyx check [--json]   Validate the Application in the current directory.
  onyx upgrade [--apply <id>] [--json]   Preview or apply a compatible upgrade.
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
} else if (command === "upgrade") {
  const args = rest.filter((arg) => arg !== "--json");
  if (args.length && (args.length !== 2 || args[0] !== "--apply" || !args[1])) {
    console.error(USAGE);
    process.exitCode = 2;
  } else {
    const result = await upgrade(
      process.cwd(),
      registryReleases(readRegistryConfig(process.cwd())),
      args[1],
    );
    const report = { ...diagnosticReport("upgrade", result.diagnostics), ...result };
    if (rest.includes("--json")) console.log(JSON.stringify(report, null, 2));
    else {
      if (result.diagnostics.length) console.error(renderDiagnostics(result.diagnostics));
      if (result.applied) console.log(`Applied ${result.applied}`);
      else if (report.ok && !result.plans.length) console.log("No compatible upgrades found.");
      for (const plan of result.plans) {
        const labels = {
          snapshot: "Ecosystem Snapshot",
          matrix: "Onyx-verified matrix",
          declared: "declared ranges",
        };
        console.log(`${plan.title} (${labels[plan.evidence]})`);
        for (const c of plan.changes)
          console.log(`  ${c.package} ${c.from ?? "absent"} → ${c.to ?? "absent"}`);
        for (const note of plan.breakingChanges)
          console.log(`  ${note.package} ${note.version} — ${note.change}. ${note.migration}`);
        if (plan.id && !result.applied) console.log(`  onyx upgrade --apply ${plan.id}`);
      }
    }
    process.exitCode = report.ok ? 0 : 1;
  }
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
