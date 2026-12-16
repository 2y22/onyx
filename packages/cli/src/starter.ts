import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import {
  DiagnosticCode,
  type EcosystemSnapshot,
  EVIDENCE_FILE,
  hasPrereleaseConsent,
  parseEvidence,
  RegistryUnavailable,
  readRegistryConfig,
  registryReleases,
  releaseSnapshot,
  satisfiesWithConsent,
  TOOLCHAIN,
} from "@onyx/compiler";
import { type Diagnostic, diagnosticReport, renderDiagnostics } from "@onyx/core";
import manifest from "../package.json" with { type: "json" };

function options(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      prerelease: { type: "string", multiple: true, default: [] },
      json: { type: "boolean" },
      release: { type: "string" },
    },
  });
}

function allowed(snapshot: EcosystemSnapshot, consent: string[]) {
  const consented = new Set(consent);
  const accepts = (name: string, version: string) =>
    satisfiesWithConsent(version, "*", hasPrereleaseConsent(consented, name));
  return (
    accepts("@onyx/core", snapshot.core) &&
    accepts("bun", snapshot.bun) &&
    Object.entries(snapshot.packages).every(
      ([name, version]) => !TOOLCHAIN.some((tool) => tool.name === name) && accepts(name, version),
    )
  );
}

async function installedSnapshot() {
  const file = join(
    dirname(Bun.resolveSync("@onyx/compiler/package.json", import.meta.dir)),
    EVIDENCE_FILE,
  );
  const evidence = parseEvidence(
    await Bun.file(file)
      .json()
      .catch(() => undefined),
  );
  if (!("error" in evidence) && evidence.snapshot?.cli === manifest.version)
    return evidence.snapshot;
}

function writeApplication(directory: string, snapshot: EcosystemSnapshot, consent: string[]) {
  const application = {
    ...(consent.length && { onyx: { prereleases: consent } }),
    private: true,
    type: "module",
    packageManager: `bun@${snapshot.bun}`,
    dependencies: { ...snapshot.packages, "@onyx/core": snapshot.core },
    devDependencies: { "@onyx/compiler": snapshot.compiler, "@onyx/cli": snapshot.cli },
  };
  mkdirSync(directory);
  writeFileSync(join(directory, "package.json"), `${JSON.stringify(application, null, 2)}\n`);
  writeFileSync(
    join(directory, "main.ts"),
    'import { version } from "@onyx/core";\n\nconsole.log("Onyx", version);\n',
  );
}

export async function scaffold(args: string[]): Promise<number> {
  let parsed: ReturnType<typeof options>;
  try {
    parsed = options(args);
  } catch {
    return 2;
  }
  const { values, positionals } = parsed;
  const [directory] = positionals;
  if (!directory || positionals.length !== 1) return 2;
  const source = registryReleases(readRegistryConfig(process.cwd()));
  const diagnostics: Diagnostic[] = [];
  const selected = values.release ?? manifest.version;
  function report(problem?: Diagnostic) {
    if (problem) diagnostics.push(problem);
    const result = diagnosticReport("new", diagnostics);
    if (values.json) console.log(JSON.stringify(result));
    else if (diagnostics.length) console.error(renderDiagnostics(diagnostics));
    return result.ok ? 0 : 1;
  }
  let snapshot: EcosystemSnapshot | undefined;
  let unavailable: string | undefined;
  try {
    const releases = await source.releases("@onyx/compiler");
    if (!releases.length) unavailable = "The registry lists no compiler releases.";
    snapshot = await releaseSnapshot(source, selected);
    if (values.release === undefined) {
      for (const release of releases.toReversed()) {
        if (Bun.semver.order(release.version, manifest.version) <= 0) break;
        const newer = await releaseSnapshot(source, release.version);
        if (!newer || !allowed(newer, values.prerelease)) continue;
        const keep =
          snapshot && allowed(snapshot, values.prerelease)
            ? ` or keep this starter with --release ${snapshot.core}`
            : "";
        const problem: Diagnostic = {
          code: DiagnosticCode.StaleStarter,
          severity: "error",
          title: "This starter is stale",
          cause: `Onyx ${manifest.version} has a newer tested Ecosystem Snapshot (${newer.core}).`,
          fix: `Run again with --release ${newer.core}${keep}.`,
        };
        return report(problem);
      }
    }
  } catch (error) {
    if (!(error instanceof RegistryUnavailable)) throw error;
    unavailable = error.message;
  }
  if (unavailable) {
    const warning: Diagnostic = {
      code: DiagnosticCode.StarterOffline,
      severity: "warning",
      title: "Could not check whether this starter is stale",
      cause: unavailable,
      fix: "Retry when the registry is available.",
    };
    diagnostics.push(warning);
    if (selected === manifest.version) snapshot = await installedSnapshot();
  }
  if (!snapshot || !allowed(snapshot, values.prerelease))
    return report({
      severity: "error",
      code: DiagnosticCode.StarterSnapshotUnavailable,
      title: "No usable Ecosystem Snapshot",
      cause: `Onyx ${selected} has no available tested snapshot with the requested Prerelease Consent.`,
      fix: "Choose an exact tested release or consent to Core candidates with --prerelease @onyx/core.",
    });
  try {
    writeApplication(directory, snapshot, values.prerelease);
  } catch (error) {
    return report({
      severity: "error",
      code: DiagnosticCode.StarterDestination,
      title: `Could not create ${directory}`,
      cause: String(error),
      fix: "Choose a new directory under a writable parent.",
    });
  }
  return report();
}
