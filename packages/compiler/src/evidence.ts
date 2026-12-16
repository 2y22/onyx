// Compatibility evidence: which exact versions were tested together, with what outcome and from
// which source. The format is docs/evidence.md; where `onyx check` reads it is ADR-0010.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import semver from "semver";
import type { InstalledPackage, InstalledTree } from "./installed-tree.ts";
import type { ReleaseSource } from "./registry.ts";
import { COMPILER } from "./toolchain.ts";

/** The file an evidence source ships at its package root. */
export const EVIDENCE_FILE = "onyx-evidence.json";

/** Bumped only when a change to the format could break a reader or a writer. */
export const EVIDENCE_SCHEMA_VERSION = 1;

/** Who produced a result: Onyx's own release testing, or a package's author. */
export type EvidenceSource = "onyx-verification" | "author-reported";

/** One run of one package's tests against one exact combination. */
export interface EvidenceRecord {
  /** The package whose tests ran, and its exact version. */
  package: string;
  version: string;
  /** The exact Core, compiler and CLI versions it ran with. */
  core: string;
  compiler: string;
  cli: string;
  /** The exact Bun version it ran on. */
  bun: string;
  /** The exact version of every Onyx Package it declares that was installed for the run. */
  dependencies?: Record<string, string>;
  outcome: "passed" | "failed";
  source: EvidenceSource;
  /** Identifies the run that produced the result, such as a CI run URL. */
  run: string;
}

export interface EcosystemSnapshot {
  core: string;
  compiler: string;
  cli: string;
  bun: string;
  run: string;
  packages: Record<string, string>;
}

function exact(version: unknown): version is string {
  if (typeof version !== "string") return false;
  const parsed = semver.parse(version);
  if (!parsed) return false;
  const canonical = parsed.build.length
    ? `${parsed.version}+${parsed.build.join(".")}`
    : parsed.version;
  return canonical === version;
}
export function isSnapshot(value: unknown): value is EcosystemSnapshot {
  return (
    isObject(value) &&
    exact(value.core) &&
    value.core === value.compiler &&
    value.core === value.cli &&
    exact(value.bun) &&
    typeof value.run === "string" &&
    value.run.trim().length > 0 &&
    isObject(value.packages) &&
    Object.entries(value.packages).every(([name, v]) => name.length > 0 && exact(v))
  );
}

export interface EvidenceFile {
  snapshot?: EcosystemSnapshot;
  schema: "onyx.evidence";
  schemaVersion: typeof EVIDENCE_SCHEMA_VERSION;
  records: EvidenceRecord[];
}

/** A record and the file it was read from, relative to the Application. */
export interface LocatedRecord extends EvidenceRecord {
  file: string;
}

/** Why an evidence file was not read, or which of its records were set aside. */
export interface EvidenceProblem {
  file: string;
  cause: string;
}

export interface Evidence {
  snapshot?: EcosystemSnapshot & { file: string };
  records: LocatedRecord[];
  problems: EvidenceProblem[];
}

export function parseEvidence(value: unknown):
  | {
      records: EvidenceRecord[];
      invalid: number;
      snapshot?: EcosystemSnapshot;
      invalidSnapshot?: true;
    }
  | { error: string } {
  if (!isObject(value) || value.schema !== "onyx.evidence")
    return { error: 'it is not an evidence file: "schema" must be "onyx.evidence"' };
  if (value.schemaVersion !== EVIDENCE_SCHEMA_VERSION)
    return {
      error: `its schemaVersion ${JSON.stringify(value.schemaVersion)} is not ${EVIDENCE_SCHEMA_VERSION}, the version this compiler reads`,
    };
  if (!Array.isArray(value.records)) return { error: '"records" must be a list' };
  const records = value.records.filter(isRecord);
  const snapshot = value.snapshot;
  if (snapshot !== undefined && !isSnapshot(snapshot))
    return { records, invalid: value.records.length - records.length, invalidSnapshot: true };
  return { records, invalid: value.records.length - records.length, ...(snapshot && { snapshot }) };
}

/**
 * Reads the evidence an Application's installed tree carries, with no network access (ADR-0010):
 * the installed compiler's file holds Onyx's results, and an Onyx Package's own file holds its
 * author's results about that package alone. A missing file is no evidence, never a problem.
 */
export function readEvidence(tree: InstalledTree, onyxPackages: InstalledPackage[]): Evidence {
  const evidence: Evidence = { records: [], problems: [] };
  const compiler = tree.root.dependencies.find((edge) => edge.name === COMPILER)?.target;
  if (compiler?.name === COMPILER) read(compiler, true, evidence);
  for (const pkg of onyxPackages) read(pkg, false, evidence);
  return evidence;
}

function read(pkg: InstalledPackage, compiler: boolean, evidence: Evidence): void {
  const file = pkg.relativeDir === "." ? EVIDENCE_FILE : `${pkg.relativeDir}/${EVIDENCE_FILE}`;
  let text: string;
  try {
    text = readFileSync(join(pkg.dir, EVIDENCE_FILE), "utf8");
  } catch {
    return;
  }
  let parsed: ReturnType<typeof parseEvidence>;
  try {
    parsed = parseEvidence(JSON.parse(text));
  } catch (error) {
    parsed = { error: `it is not valid JSON (${(error as Error).message})` };
  }
  if ("error" in parsed) {
    evidence.problems.push({ file, cause: parsed.error });
    return;
  }
  if (parsed.invalid > 0)
    evidence.problems.push({
      file,
      cause: `${parsed.invalid} of its records lack a required field or have one of the wrong type`,
    });
  if (parsed.invalidSnapshot)
    evidence.problems.push({
      file,
      cause:
        "its Ecosystem Snapshot lacks exact lockstep versions, exact package versions or a run",
    });
  if (parsed.snapshot) {
    if (compiler && pkg.version === parsed.snapshot.compiler)
      evidence.snapshot = { ...parsed.snapshot, file };
    else
      evidence.problems.push({
        file,
        cause: "only the Application's compiler can carry its own Ecosystem Snapshot",
      });
  }
  let claimed = 0;
  let foreign = 0;
  for (const record of parsed.records) {
    if (!compiler && record.source !== "author-reported") claimed++;
    else if (!compiler && record.package !== pkg.name) foreign++;
    else evidence.records.push({ ...record, file });
  }
  if (claimed > 0)
    evidence.problems.push({
      file,
      cause: `${claimed} of its records claim Onyx verification, which only the installed compiler's evidence can carry`,
    });
  if (foreign > 0)
    evidence.problems.push({
      file,
      cause: `${foreign} of its records are about packages other than ${pkg.name}, and a package's author reports only on that package`,
    });
}

const STRING_FIELDS = ["package", "version", "core", "compiler", "cli", "bun", "run"] as const;

function isRecord(value: unknown): value is EvidenceRecord {
  if (!isObject(value)) return false;
  if (!STRING_FIELDS.every((field) => typeof value[field] === "string")) return false;
  if (value.outcome !== "passed" && value.outcome !== "failed") return false;
  if (value.source !== "onyx-verification" && value.source !== "author-reported") return false;
  const deps = value.dependencies;
  return (
    deps === undefined ||
    (isObject(deps) && Object.values(deps).every((v) => typeof v === "string"))
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function recordEvidence(
  path: string,
  records: readonly EvidenceRecord[],
  snapshot?: EcosystemSnapshot,
): void {
  if (snapshot && !isSnapshot(snapshot))
    throw new Error("An Ecosystem Snapshot requires exact versions and a run");
  const original = JSON.parse(readFileSync(path, "utf8"));
  const parsed = parseEvidence(original);
  if ("error" in parsed) throw new Error(`${path} can't be recorded into: ${parsed.error}`);
  if (parsed.invalidSnapshot) throw new Error(`${path} has an invalid Ecosystem Snapshot`);
  if (parsed.invalid > 0)
    throw new Error(`${path} can't be recorded into: ${parsed.invalid} of its records are invalid`);
  const known = new Set(parsed.records.map(recordKey));
  const added = records.filter((record) => !known.has(recordKey(record)));
  const file: EvidenceFile = {
    ...original,
    ...(snapshot && { snapshot }),
    schema: "onyx.evidence",
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    records: [...parsed.records, ...added],
  };
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
}

function recordKey(record: EvidenceRecord): string {
  const { dependencies = {}, ...rest } = record;
  return JSON.stringify([
    ...Object.entries(rest).sort(([a], [b]) => a.localeCompare(b)),
    Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

export async function releaseSnapshot(
  source: ReleaseSource,
  version: string,
): Promise<EcosystemSnapshot | undefined> {
  const releases = await source.releases(COMPILER);
  const onyx = releases.find((r) => r.version === version)?.manifest.onyx;
  if (!isObject(onyx)) return;
  const snapshot = onyx.snapshot;
  return isSnapshot(snapshot) && snapshot.compiler === version ? snapshot : undefined;
}
