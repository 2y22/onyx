import type { PackageChange, UpgradeChoice, UpgradeChoices } from "@onyx/core";
import semver from "semver";
import { isBounded } from "./core-ranges.ts";
import type { DependencyEdge, InstalledPackage, InstalledTree } from "./installed-tree.ts";
import { CORE, consentsTo, coreEdge, coreRange, onyxPackages, satisfies } from "./onyx-packages.ts";
import type { Release, ReleaseSource } from "./registry.ts";
import { TOOLCHAIN } from "./toolchain.ts";

const TOOL_NAMES: readonly string[] = TOOLCHAIN.map((t) => t.name);
const OWNER_PATHS = 50;

interface Plan {
  owner?: { edge: DependencyEdge; release: Release };
  core: string;
}

interface Requirements {
  ranges: string[];
  coreDependencies: string[];
}

export interface Move {
  edge: DependencyEdge;
  accept?: (release: Release) => boolean;
}

export interface ChooseOptions {
  coreOnly?: boolean;
  otherwise?: DependencyEdge[];
}

export interface Planner {
  choose(moves: Move[], options?: ChooseOptions): Promise<UpgradeChoice[]>;
  toolchainVersions(): Promise<string[]>;
  fits(core: string): Promise<boolean>;
  ownerOf(pkg: InstalledPackage): DependencyEdge | undefined;
}

export async function allowedReleases(tree: InstalledTree, source: ReleaseSource, name: string) {
  return (await source.releases(name)).filter((r) => !r.prerelease || consentsTo(tree, name));
}

export function planner(tree: InstalledTree, source: ReleaseSource): Planner {
  const rootCore = tree.root.dependencies.find((e) => e.name === CORE)?.target;
  const installedCore = (rootCore ?? tree.named(CORE)[0])?.version;
  const installed = installedRequirements(tree);
  let versions: Promise<string[]> | undefined;

  const allowed = (name: string) => allowedReleases(tree, source, name);

  const requirementsOf = async (release: Release): Promise<Requirements | undefined> => {
    const found: Requirements = { ranges: [], coreDependencies: [] };
    const seen = new Set<string>();
    const visit = async (r: Release): Promise<boolean> => {
      const key = `${r.name}@${r.version}`;
      if (seen.has(key)) return true;
      seen.add(key);
      const names = (fields: Readonly<Record<string, string>>[]) => fields.some((f) => CORE in f);
      if (names([r.dependencies, r.optionalDependencies, r.peerDependencies])) {
        if (r.coreRange === undefined || !isBounded(r.coreRange)) return false;
        found.ranges.push(r.coreRange);
      }
      for (const spec of [r.dependencies[CORE], r.optionalDependencies[CORE]]) {
        if (spec !== undefined) found.coreDependencies.push(spec);
      }
      const edges = [
        ...entries(r.dependencies, "dependency"),
        ...entries(r.optionalDependencies, "optional"),
        ...entries(r.peerDependencies, "peer").filter(
          ([n]) => r.peerDependenciesMeta[n]?.optional !== true,
        ),
      ];
      for (const [name, spec, kind] of edges) {
        if (name === CORE || TOOL_NAMES.includes(name)) continue;
        if (kind === "peer") {
          const copy =
            tree.root.dependencies.find((e) => e.name === name)?.target ?? tree.named(name)[0];
          if (copy) {
            if (semver.validRange(spec) && !satisfies(tree, name, copy.version, spec)) return false;
            continue;
          }
        }
        if (!semver.validRange(spec)) continue;
        const match = (await allowed(name))
          .filter((c) => satisfies(tree, name, c.version, spec))
          .at(-1);
        if (!match) {
          if (kind === "optional") continue;
          return false;
        }
        if (!(await visit(match))) return false;
      }
      return true;
    };
    return (await visit(release)) ? found : undefined;
  };

  const holds = async (plan: Plan): Promise<boolean> => {
    const moved = plan.owner?.edge.target;
    const kept = installed.filter((r) => !moved || !r.owners.every((o) => o === moved));
    const ranges = kept.flatMap((r) => r.ranges);
    const coreDependencies = kept.flatMap((r) => r.coreDependencies);
    if (plan.owner) {
      const brought = await requirementsOf(plan.owner.release);
      if (!brought) return false;
      ranges.push(...brought.ranges);
      coreDependencies.push(...brought.coreDependencies);
    }
    return (
      ranges.every((range) => satisfies(tree, CORE, plan.core, range)) &&
      coreDependencies.every(
        (spec) => !semver.validRange(spec) || satisfies(tree, CORE, plan.core, spec),
      )
    );
  };

  const toolchainVersions = () => {
    versions ??= (async () => {
      const [core = [], ...tools] = await Promise.all(TOOL_NAMES.map(allowed));
      return core
        .map((r) => r.version)
        .filter((v) => tools.every((releases) => releases.some((r) => r.version === v)));
    })();
    return versions;
  };

  const ownerPlan = async (
    edge: DependencyEdge,
    accept: (r: Release) => boolean,
  ): Promise<Plan | undefined> => {
    const from = edge.target?.version;
    const releases = (await allowed(edge.target?.name ?? edge.name)).filter(
      (r) => r.version !== from && accept(r),
    );
    const newer = releases.filter((r) => !from || semver.gt(r.version, from)).reverse();
    const older = releases.filter((r) => from && semver.lt(r.version, from)).reverse();
    if (installedCore) {
      for (const release of newer) {
        const plan = { owner: { edge, release }, core: installedCore };
        if (await holds(plan)) return plan;
      }
    }
    const cores = (await toolchainVersions()).filter((v) => v !== installedCore).reverse();
    for (const release of newer) {
      for (const core of cores) {
        const plan = { owner: { edge, release }, core };
        if (await holds(plan)) return plan;
      }
    }
    if (installedCore) {
      for (const release of older) {
        const plan = { owner: { edge, release }, core: installedCore };
        if (await holds(plan)) return plan;
      }
    }
    return undefined;
  };

  const coreOnlyPlan = async (): Promise<Plan | undefined> => {
    for (const core of (await toolchainVersions()).reverse()) {
      if (core !== installedCore && (await holds({ core }))) return { core };
    }
    return undefined;
  };

  const toolchainChanges = (core: string): PackageChange[] =>
    TOOL_NAMES.flatMap((name) => {
      const from = tree.root.dependencies.find((e) => e.name === name)?.target?.version;
      return from === core ? [] : [{ package: name, ...(from ? { from } : {}), to: core }];
    });

  const describe = (plan: Plan): UpgradeChoice => {
    const changes: PackageChange[] = [];
    const parts: string[] = [];
    let older = false;
    if (plan.owner) {
      const { edge, release } = plan.owner;
      const from = edge.target?.version;
      changes.push({ package: edge.name, ...(from ? { from } : {}), to: release.version });
      const back = from !== undefined && semver.lt(release.version, from);
      older ||= back;
      parts.push(
        from === undefined
          ? `Add ${edge.name} ${release.version}`
          : back
            ? `Use the older release ${edge.name} ${release.version}`
            : `Update ${edge.name} to ${release.version}`,
      );
    }
    const coordinated = plan.core !== installedCore;
    if (coordinated) {
      changes.push(...toolchainChanges(plan.core));
      const back = installedCore !== undefined && semver.lt(plan.core, installedCore);
      older ||= back;
      const move = back
        ? `move Core, the compiler and the CLI together back to the older ${plan.core}`
        : `upgrade Core, the compiler and the CLI together to ${plan.core}`;
      parts.push(parts.length ? move : move.charAt(0).toUpperCase() + move.slice(1));
    }
    const title = coordinated
      ? parts.join(" and ")
      : `${parts[0]}, which works with the installed Core ${installedCore}`;
    return { kind: coordinated ? "coordinated" : "individual", older, title, changes };
  };

  return {
    toolchainVersions,
    fits: (core) => holds({ core }),
    ownerOf(pkg) {
      const [path] = tree.pathsTo(pkg, 1);
      return path?.[0];
    },
    async choose(moves, { coreOnly = true, otherwise = moves.map((m) => m.edge) } = {}) {
      const plans: Plan[] = [];
      for (const { edge, accept = () => true } of moves) {
        const plan = await ownerPlan(edge, accept);
        if (plan && !plans.some((p) => p.owner?.edge.name === edge.name)) plans.push(plan);
      }
      const alone = coreOnly ? await coreOnlyPlan() : undefined;
      if (alone) plans.push(alone);
      if (plans.length === 0) return unique(otherwise).map((edge) => replace(edge));
      const rank = (c: UpgradeChoice) => (c.older ? 2 : c.kind === "individual" ? 0 : 1);
      return plans.map(describe).sort((a, b) => rank(a) - rank(b));
    },
  };
}

function replace(edge: DependencyEdge): UpgradeChoice {
  const from = edge.target?.version;
  return {
    kind: "replace",
    older: false,
    title: `Replace or remove ${edge.name}: no published release of it works with a Core that every other package supports`,
    changes: [{ package: edge.name, ...(from ? { from } : {}) }],
  };
}

function installedRequirements(tree: InstalledTree) {
  const roots = new Set(tree.root.dependencies.flatMap((e) => (e.target ? [e.target] : [])));
  const owners = (pkg: InstalledPackage) =>
    roots.has(pkg)
      ? [pkg]
      : tree.pathsTo(pkg, OWNER_PATHS).flatMap((path) => (path[0]?.target ? [path[0].target] : []));
  return onyxPackages(tree).map((pkg) => {
    const range = coreRange(pkg);
    const edge = coreEdge(pkg);
    return {
      owners: owners(pkg),
      ranges: range !== undefined && isBounded(range) ? [range] : [],
      coreDependencies: edge && edge.kind !== "peerDependencies" ? [edge.spec] : [],
    };
  });
}

function unique(edges: DependencyEdge[]): DependencyEdge[] {
  return [...new Map(edges.map((e) => [e.name, e])).values()];
}

export async function computeChoices(
  compute: () => Promise<UpgradeChoice[]>,
): Promise<UpgradeChoices> {
  try {
    return { status: "computed", choices: await compute() };
  } catch (error) {
    return {
      status: "unavailable",
      reason: `Upgrade choices couldn't be computed. ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function entries<K extends string>(
  specs: Readonly<Record<string, string>>,
  kind: K,
): [name: string, spec: string, kind: K][] {
  return Object.entries(specs).map(([name, spec]) => [name, spec, kind]);
}
