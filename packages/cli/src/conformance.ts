import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  checkPackageRelease,
  DiagnosticCode,
  EVIDENCE_FILE,
  EVIDENCE_SCHEMA_VERSION,
  readRegistryConfig,
  recordEvidence,
  registryReleases,
  testRelease,
} from "@onyx/compiler";
import { type Diagnostic, diagnosticReport, renderDiagnostics } from "@onyx/core";

function failure(cause: string): Diagnostic {
  return {
    code: DiagnosticCode.ConformanceFailed,
    severity: "error",
    title: "Package conformance failed",
    cause,
    fix: "Resolve the reported problem and rerun onyx conformance before publishing.",
  };
}

async function run(dir: string, run: string, candidates: boolean) {
  const releases = registryReleases(readRegistryConfig(dir));
  const diagnostics = await checkPackageRelease(dir, releases);
  if (diagnostics.length) return { diagnostics, combinations: [] };
  const result = await testRelease(dir, {
    releases,
    env: process.env,
    run,
    source: "author-reported",
    candidates,
  });
  if (result.records.length) {
    const path = join(dir, EVIDENCE_FILE);
    if (!existsSync(path))
      writeFileSync(
        path,
        JSON.stringify({
          schema: "onyx.evidence",
          schemaVersion: EVIDENCE_SCHEMA_VERSION,
          records: [],
        }),
      );
    recordEvidence(path, result.records);
  }
  const blocked = result.combinations.filter((c) => c.mandatory && c.status !== "passed");
  for (const [index, reason] of result.blocked.entries()) {
    diagnostics.push(...(blocked[index]?.diagnostics ?? [failure(reason)]));
  }
  return { diagnostics, combinations: result.combinations };
}

export async function conformance(args: string[]) {
  let values: { run?: string; candidates?: boolean; json?: boolean };
  try {
    ({ values } = parseArgs({
      args,
      options: {
        candidates: { type: "boolean" },
        run: { type: "string" },
        json: { type: "boolean" },
      },
    }));
    if (values.run !== undefined && !values.run.trim())
      throw new Error("--run requires a nonempty identifier");
  } catch (error) {
    console.error(String(error));
    return 2;
  }
  const { diagnostics, combinations } = await run(
    process.cwd(),
    values.run ?? crypto.randomUUID(),
    values.candidates ?? false,
  ).catch((error: unknown) => ({
    diagnostics: [failure(error instanceof Error ? error.message : String(error))],
    combinations: [],
  }));
  const report = { ...diagnosticReport("conformance", diagnostics), combinations };
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const c of combinations)
      console.log(
        `Core ${c.core} (${c.roles.join(", ")}): ${c.status}${c.reason ? ` ${c.reason}` : ""}`,
      );
    if (diagnostics.length) console.error(renderDiagnostics(diagnostics));
  }
  return report.ok ? 0 : 1;
}
