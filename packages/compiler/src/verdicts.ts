import semver from "semver";
import { DiagnosticCode } from "./codes.ts";
import { conflictingCoreRanges, coreRangeIssue } from "./core-ranges.ts";
import type { Evidence, EvidenceSource, LocatedRecord } from "./evidence.ts";
import type { InstalledPackage, InstalledTree } from "./installed-tree.ts";
import {
  CLI,
  COMPILER,
  CORE,
  coreEdge,
  coreRange,
  onyxPackages,
  pathTo,
  satisfies,
} from "./onyx-packages.ts";

export type Verdict = "tested" | "untested" | "conflict";

export interface EvidenceCitation {
  source: EvidenceSource;
  run: string;
  file: string;
}

export interface Relationship {
  package: string;
  version: string;
  dependency: string;
  installed?: string;
  required?: string;
  path: string[];
  verdict: Verdict;
  evidence?: EvidenceCitation[];
  gap?: string;
  recordedFailures?: EvidenceCitation[];
  codes?: string[];
}

export interface SnapshotComparison {
  release: string;
  run: string;
  testedTogether: boolean;
  outside: { package: string; installed?: string; expected?: string }[];
}

export interface Compatibility {
  snapshot?: SnapshotComparison;
  bun: string;
  relationships: Relationship[];
}

export function compatibilityVerdicts(
  tree: InstalledTree,
  evidence: Evidence,
  bun: string,
  narrowed?: ReadonlyMap<InstalledPackage, unknown>,
): Compatibility {
  const [core] = tree.named(CORE);
  const [compiler] = tree.named(COMPILER);
  const [cli] = tree.named(CLI);
  const toolchain = { core: core?.version, compiler: compiler?.version, cli: cli?.version };
  const packages = onyxPackages(tree);
  const snapshot = evidence.snapshot;
  const outside: SnapshotComparison["outside"] = [];
  if (snapshot) {
    if (snapshot.bun !== bun)
      outside.push({ package: "Bun", installed: bun, expected: snapshot.bun });
    for (const pkg of packages) {
      const expected = Object.hasOwn(snapshot.packages, pkg.name)
        ? snapshot.packages[pkg.name]
        : undefined;
      if (expected !== pkg.version)
        outside.push({ package: pkg.name, installed: pkg.version, expected });
    }
    for (const [name, expected] of Object.entries(snapshot.packages)) {
      if (!packages.some((pkg) => pkg.name === name)) outside.push({ package: name, expected });
    }
  }
  const conflicting = conflictingCoreRanges(tree, packages);
  const relationships: Relationship[] = [];
  for (const pkg of packages) {
    const path = pathTo(tree, pkg);
    const deps = onyxDependencies(pkg);
    const combination = judge(
      pkg,
      deps,
      toolchain,
      bun,
      evidence.records,
      outside.length === 0 ? snapshot : undefined,
    );
    const edge = coreEdge(pkg) as NonNullable<ReturnType<typeof coreEdge>>;
    const pkgCore = edge.target ?? core;
    const range = coreRange(pkg);
    const coreCodes: string[] = [];
    const issue = coreRangeIssue(tree, pkg, pkgCore, conflicting);
    if (issue) coreCodes.push(issue);
    if (narrowed?.has(pkg)) coreCodes.push(DiagnosticCode.NarrowedCoreRange);
    relationships.push(
      relationship(pkg, CORE, pkgCore?.version, range, path, coreCodes, combination),
    );

    for (const { name, spec, optional, target } of pkg.dependencies) {
      if (name === CORE) continue;
      if (!target) {
        if (optional) continue;
        relationships.push(
          relationship(pkg, name, undefined, spec, path, [
            DiagnosticCode.MissingRequiredDependency,
          ]),
        );
        continue;
      }
      if (!coreEdge(target)) continue;
      const outOfRange =
        semver.validRange(spec) !== null && !satisfies(tree, name, target.version, spec);
      const codes = outOfRange ? [DiagnosticCode.DependencyOutOfRange] : [];
      relationships.push(
        relationship(pkg, target.name, target.version, spec, path, codes, combination),
      );
    }
  }
  if (!snapshot) return { bun, relationships };
  return {
    bun,
    relationships,
    snapshot: {
      release: snapshot.core,
      run: snapshot.run,
      testedTogether: outside.length === 0 && relationships.every((r) => r.verdict === "tested"),
      outside,
    },
  };
}

type Judgement = Pick<Relationship, "verdict" | "evidence" | "gap" | "recordedFailures">;

function relationship(
  pkg: InstalledPackage,
  dependency: string,
  installed: string | undefined,
  required: string | undefined,
  path: string[],
  codes: string[],
  combination?: Judgement,
): Relationship {
  return {
    package: pkg.name,
    version: pkg.version,
    dependency,
    ...(installed === undefined ? {} : { installed }),
    ...(required === undefined ? {} : { required }),
    path,
    ...(codes.length > 0 || !combination ? { verdict: "conflict", codes } : combination),
  };
}

function onyxDependencies(pkg: InstalledPackage): Record<string, string> {
  const deps: Record<string, string> = {};
  for (const { name, target } of pkg.dependencies) {
    if (name !== CORE && target && coreEdge(target)) deps[target.name] = target.version;
  }
  return deps;
}

function judge(
  pkg: InstalledPackage,
  deps: Record<string, string>,
  toolchain: { core?: string; compiler?: string; cli?: string },
  bun: string,
  records: LocatedRecord[],
  snapshot: Evidence["snapshot"],
): Judgement {
  const sameExceptBun = records.filter(
    (r) =>
      r.package === pkg.name &&
      r.version === pkg.version &&
      r.core === toolchain.core &&
      r.compiler === toolchain.compiler &&
      r.cli === toolchain.cli &&
      sameDependencies(r.dependencies ?? {}, deps),
  );
  const exact = sameExceptBun.filter((r) => r.bun === bun);
  const passed = exact.filter((r) => r.outcome === "passed").map(cite);
  if (snapshot)
    passed.push({ source: "onyx-verification", run: snapshot.run, file: snapshot.file });
  const failed = exact.filter((r) => r.outcome === "failed").map(cite);
  if (failed.length > 0)
    return {
      verdict: "untested",
      gap: "a recorded run of this exact combination failed, so it is not reported as tested",
      recordedFailures: failed,
    };
  if (passed.length > 0) return { verdict: "tested", evidence: passed };
  const otherBuns = [...new Set(sameExceptBun.map((r) => r.bun))];
  const combination = describe(pkg, deps, toolchain, bun);
  return {
    verdict: "untested",
    gap:
      otherBuns.length > 0
        ? `${combination} was tested only on Bun ${otherBuns.join(", ")}, not on the running Bun ${bun}`
        : `no evidence records ${combination}`,
  };
}

function describe(
  pkg: InstalledPackage,
  deps: Record<string, string>,
  toolchain: { core?: string; compiler?: string; cli?: string },
  bun: string,
): string {
  const with_ = Object.entries(deps).map(([name, version]) => `, ${name} ${version}`);
  return `${pkg.name} ${pkg.version} with Core ${toolchain.core}, compiler ${toolchain.compiler}, CLI ${toolchain.cli}${with_.join("")} on Bun ${bun}`;
}

function sameDependencies(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

function cite(record: LocatedRecord): EvidenceCitation {
  return { source: record.source, run: record.run, file: record.file };
}

const SOURCE_LABEL: Record<EvidenceSource, string> = {
  "onyx-verification": "Onyx verification",
  "author-reported": "author-reported, not Onyx verification",
};

export function renderCompatibility(compatibility: Compatibility): string {
  const lines = [`Compatibility on Bun ${compatibility.bun}:`];
  const snapshot = compatibility.snapshot;
  if (snapshot) {
    const label = `Ecosystem Snapshot ${snapshot.release} (${snapshot.run})`;
    if (snapshot.testedTogether) lines.push(`  tested together in ${label}`);
    else if (!snapshot.outside.length)
      lines.push(`  ${label} matches versions but has conflicting evidence or declarations`);
    for (const diff of snapshot.outside)
      lines.push(
        `  ${diff.package} ${diff.installed ?? "(not installed)"} outside ${label}, expected ${diff.expected ?? "(not included)"}`,
      );
  }
  for (const r of compatibility.relationships) {
    const installed = r.installed === undefined ? "(not installed)" : r.installed;
    const required = r.required === undefined ? "" : ` (required ${r.required})`;
    lines.push(
      `  ${r.verdict.padEnd(10)}${r.package} ${r.version} → ${r.dependency} ${installed}${required}`,
    );
    const cite = (c: EvidenceCitation) => `${c.run} in ${c.file}`;
    for (const c of r.evidence ?? []) lines.push(`    ${SOURCE_LABEL[c.source]}: ${cite(c)}`);
    if (r.gap !== undefined) lines.push(`    gap: ${r.gap}`);
    for (const c of r.recordedFailures ?? [])
      lines.push(`    recorded failure, ${SOURCE_LABEL[c.source]}: ${cite(c)}`);
    if (r.codes?.length) lines.push(`    reported by ${r.codes.join(", ")}`);
  }
  return `${lines.join("\n")}\n`;
}

export function summarizeCompatibility(compatibility: Compatibility): string {
  const counts = (["tested", "untested", "conflict"] as const)
    .map((verdict) => ({
      verdict: verdict === "conflict" ? "in conflict" : verdict,
      count: compatibility.relationships.filter((r) => r.verdict === verdict).length,
    }))
    .filter(({ count }) => count > 0);
  return counts
    .map(({ verdict, count }, i) =>
      i === 0
        ? `${count} ${count === 1 ? "relationship" : "relationships"} ${verdict}`
        : `${count} ${verdict}`,
    )
    .join(", ");
}
