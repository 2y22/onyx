import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PackageChange } from "@onyx/core";
import semver from "semver";
import type { CheckResult } from "./check.ts";
import { checkWithChoices } from "./check.ts";
import { DiagnosticCode } from "./codes.ts";
import { type Evidence, readEvidence, releaseSnapshot } from "./evidence.ts";
import { type InstalledTree, readInstalledTree } from "./installed-tree.ts";
import {
  CORE,
  coreRange,
  onyxPackages,
  satisfies,
  unconsentedPrerelease,
} from "./onyx-packages.ts";
import type { ReleaseSource } from "./registry.ts";
import { isMigration, type Migration } from "./release-notes.ts";
import { TOOLCHAIN } from "./toolchain.ts";
import { allowedReleases, planner } from "./upgrade-choices.ts";
import { compatibilityVerdicts } from "./verdicts.ts";

interface UpgradePlan {
  id?: string;
  kind: "individual" | "coordinated" | "keep";
  title: string;
  changes: PackageChange[];
  breakingChanges: Awaited<ReturnType<typeof guidance>>;
  evidence: "declared" | "snapshot" | "matrix";
}

async function install(dir: string, tree: InstalledTree, changes: Pin[]) {
  const manifest = structuredClone(tree.root.manifest);
  for (const change of changes) {
    const edge = tree.root.dependencies.find((e) => e.name === change.package);
    if (edge) (manifest[edge.kind] as Record<string, string>)[edge.name] = change.to;
  }
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const file of ["bun.lock", "bunfig.toml", ".npmrc"]) {
    const path = join(tree.root.dir, file);
    if (existsSync(path)) copyFileSync(path, join(dir, file));
  }
  const child = Bun.spawn([process.execPath, "install", "--ignore-scripts"], {
    cwd: dir,
    stdout: "ignore",
    stderr: "pipe",
    env: process.env,
  });
  const error = await child.stderr.text();
  if (await child.exited) return error || "bun install failed";
}

type Pin = Required<PackageChange>;

async function* candidates(tree: InstalledTree, releases: ReleaseSource, current: string) {
  const packages = onyxPackages(tree);
  const direct = [];
  for (const edge of tree.root.dependencies) {
    const pkg = edge.target;
    if (!pkg || !packages.includes(pkg) || pkg.name !== edge.name || !semver.validRange(edge.spec))
      continue;
    const newer = (await allowedReleases(tree, releases, pkg.name)).filter((r) =>
      semver.gt(r.version, pkg.version),
    );
    direct.push({ pkg, newer });
  }
  const cores = await planner(tree, releases).toolchainVersions();
  for (const core of [current, ...cores.filter((v) => semver.gt(v, current))]) {
    const coordinated = core !== current;
    const tools = coordinated
      ? TOOLCHAIN.map((t) => ({ package: t.name, from: current, to: core }))
      : [];
    let combinations: Pin[][] = [tools];
    for (const { pkg, newer } of direct) {
      const matches = (range: string | undefined) => range && satisfies(tree, CORE, core, range);
      const options = newer
        .filter((r) => matches(r.coreRange))
        .map((r) => ({ package: pkg.name, from: pkg.version, to: r.version }));
      combinations = combinations.flatMap((changes) => [
        ...(matches(coreRange(pkg)) ? [changes] : []),
        ...(coordinated || !changes.length ? options.map((pin) => [...changes, pin]) : []),
      ]);
    }
    for (const changes of combinations) if (changes.length) yield { core, changes, coordinated };
  }
}

async function validate(dir: string, core: string, releases: ReleaseSource) {
  return checkWithChoices(dir, {
    releases,
    cli: { version: core, manifestPath: join(dir, "node_modules/@onyx/cli/package.json") },
  });
}

interface UpgradeResult extends CheckResult {
  plans: UpgradePlan[];
  applied?: string;
}
function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 12);
}
export async function upgrade(
  projectDir: string,
  releases: ReleaseSource,
  apply?: string,
): Promise<UpgradeResult> {
  try {
    const tree = readInstalledTree(projectDir);
    const current = tree.named(CORE)[0]?.version;
    if (!current) throw new Error("Install the Application’s pinned Core before upgrading.");
    const baseline = await validate(projectDir, current, releases);
    if (!baseline.compatibility) return { ...baseline, plans: [] };
    const published = readEvidence(tree, []);
    const plans: UpgradePlan[] = [];
    const diagnostics: CheckResult["diagnostics"] = [];
    const independent = new Set<string>();
    const viable = new Set<string>();
    const keep = new Set<string>();
    for await (const { core, changes, coordinated } of candidates(tree, releases, current)) {
      const key = digest(changes);
      if (apply && !apply.startsWith(`${key}-`)) continue;
      const dir = mkdtempSync(join(dirname(projectDir), ".onyx-upgrade-"));
      try {
        const failure = await install(dir, tree, changes);
        if (failure) {
          if (apply) throw new Error(failure);
          diagnostics.push({
            code: DiagnosticCode.UpgradeFailed,
            severity: "warning",
            title: `Skipped ${changes.map((c) => `${c.package}@${c.to}`).join(", ")}`,
            cause: failure,
            fix: "Check that the required releases are available in the configured registry.",
          });
          continue;
        }
        const installed = readInstalledTree(dir);
        if (installed.packages.some((p) => unconsentedPrerelease(tree, p.name, p.version)))
          continue;
        const checked = await validate(dir, core, releases);
        if (checked.diagnostics.some((d) => d.severity === "error")) {
          if (apply) return { ...checked, plans: [] };
          continue;
        }
        const all = dependencyChanges(tree, installed, changes);
        if (!all) continue;
        const plan: UpgradePlan = {
          kind: coordinated ? "coordinated" : "individual",
          title: coordinated ? "Upgrade Core, compiler and CLI together" : "Upgrade one package",
          changes: all,
          breakingChanges: await guidance(all, releases),
          evidence: await rank(installed, core, releases, published),
        };
        if (!coordinated) independent.add(key);
        if (coordinated && !apply) {
          viable.add(key);
          const extras = changes.slice(TOOLCHAIN.length);
          if (
            plan.evidence === "declared" &&
            extras.some(
              (pin) =>
                independent.has(digest([pin])) &&
                viable.has(digest(changes.filter((c) => c !== pin))),
            )
          )
            continue;
          for (const change of extras) keep.add(`${change.package} ${change.from}`);
        }
        plan.id = `${key}-${digest(plan)}`;
        if (apply === plan.id) {
          commit(dir, projectDir);
          return { ...checked, plans: [plan], applied: apply };
        }
        plans.push(plan);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    if (apply) throw new Error("The selected plan is no longer available.");
    if (keep.size && !baseline.diagnostics.some((d) => d.severity === "error")) {
      plans.push({
        kind: "keep",
        title: `Keep ${[...keep].join(", ")} with Core ${current}`,
        changes: [],
        breakingChanges: [],
        evidence: await rank(tree, current, releases),
      });
    }
    const priority = { snapshot: 0, matrix: 1, declared: 2 };
    return {
      plans: plans.sort((a, b) => priority[a.evidence] - priority[b.evidence]),
      diagnostics,
    };
  } catch (error) {
    return {
      plans: [],
      diagnostics: [
        {
          code: DiagnosticCode.UpgradeFailed,
          severity: "error",
          title: "Unable to complete the upgrade",
          cause: error instanceof Error ? error.message : String(error),
          fix: "Check the installation and registry, then run onyx upgrade for a fresh preview.",
        },
      ],
    };
  }
}

async function rank(
  tree: InstalledTree,
  core: string,
  releases: ReleaseSource,
  published?: Evidence,
): Promise<UpgradePlan["evidence"]> {
  const evidence = readEvidence(tree, onyxPackages(tree));
  if (published) evidence.records.push(...published.records);
  const snapshot = await releaseSnapshot(releases, core);
  if (snapshot) evidence.snapshot = { ...snapshot, file: "@onyx/compiler/package.json" };
  const result = compatibilityVerdicts(tree, evidence, Bun.version);
  if (result.snapshot?.testedTogether) return "snapshot";
  if (
    result.relationships.length &&
    result.relationships.every((r) => r.evidence?.some((c) => c.source === "onyx-verification"))
  )
    return "matrix";
  return "declared";
}

function dependencyChanges(
  before: InstalledTree,
  after: InstalledTree,
  pins: Pin[],
): PackageChange[] | undefined {
  const changes: PackageChange[] = [...pins];
  const installed = onyxPackages(after);
  if (onyxPackages(before).some((p) => !installed.some((next) => next.name === p.name))) return;
  for (const edge of before.root.dependencies) {
    const expected = pins.find((p) => p.package === edge.name)?.to ?? edge.target?.version;
    if (after.root.dependencies.find((e) => e.name === edge.name)?.target?.version !== expected)
      return;
  }
  const names = new Set([...before.packages, ...after.packages].map((p) => p.name));
  for (const name of names) {
    const old = before.named(name).map((p) => p.version);
    const next = after.named(name).map((p) => p.version);
    for (const pin of pins.filter((p) => p.package === name)) {
      old.splice(old.indexOf(pin.from), 1);
      next.splice(next.indexOf(pin.to), 1);
    }
    for (const version of [...old]) {
      const i = next.indexOf(version);
      if (i >= 0) {
        old.splice(old.indexOf(version), 1);
        next.splice(i, 1);
      }
    }
    old.sort(Bun.semver.order);
    next.sort(Bun.semver.order);
    while (old.length || next.length) {
      const from = old.pop(),
        to = next.pop();
      if (from && to && Bun.semver.order(from, to) > 0) return;
      changes.push({ package: name, from, to });
    }
  }
  return changes;
}

async function guidance(changes: PackageChange[], source: ReleaseSource) {
  const notes: (Migration & { package: string; version: string })[] = [];
  for (const { package: name, from, to } of changes) {
    if (!to || !semver.valid(to)) continue;
    for (const { version, manifest, prerelease } of await source.releases(name)) {
      if (
        from && semver.valid(from)
          ? semver.lte(version, from) || semver.gt(version, to)
          : version !== to
      )
        continue;
      if (prerelease && version !== to && !semver.prerelease(to)) continue;
      const meta = manifest.onyx;
      if (
        !meta ||
        typeof meta !== "object" ||
        !("breakingChanges" in meta) ||
        !Array.isArray(meta.breakingChanges)
      )
        continue;
      for (const { change, migration } of meta.breakingChanges.filter(isMigration))
        notes.push({ package: name, version, change, migration });
    }
  }
  return notes;
}

function commit(dir: string, projectDir: string) {
  const undo: (() => void)[] = [];
  function move(from: string, to: string) {
    renameSync(from, to);
    undo.push(() => renameSync(to, from));
  }
  try {
    for (const file of ["node_modules", "bun.lock", "package.json"]) {
      const target = join(projectDir, file);
      if (existsSync(target)) move(target, join(dir, `previous-${file}`));
      move(join(dir, file), target);
    }
  } catch (error) {
    for (const revert of undo.reverse()) revert();
    throw error;
  }
}
