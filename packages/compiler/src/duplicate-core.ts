import type { DependencyPathFact, Diagnostic } from "@onyx/core";
import type { Check } from "./check.ts";
import { DiagnosticCode } from "./codes.ts";
import {
  type DependencyEdge,
  type InstalledPackage,
  type InstalledTree,
  pathLabels,
} from "./installed-tree.ts";

import { CORE } from "./toolchain.ts";
/** The most dependency paths listed per copy; a large tree can reach one along very many. */
const MAX_PATHS_PER_COPY = 20;

/**
 * Rejects an installed tree with more than one physical copy of Core, even at one version,
 * because each copy is its own module instance. It reports, and never removes, adds or
 * re-links a copy.
 */
export const duplicateCoreCheck: Check = {
  name: "duplicate Core",
  choices(_diagnostic, context) {
    const tree = context.installedTree();
    const resolved = tree.root.dependencies.find((e) => e.name === CORE)?.target;
    const copies = tree.named(CORE);
    const kept = resolved ?? copies[0];
    const planner = context.planner();
    const nestsACopy = (pkg: InstalledPackage) =>
      pkg.dependencies.some((e) => e.target && e.target !== kept && copies.includes(e.target));
    const owners = tree.packages.filter(nestsACopy).flatMap((pkg) => planner.ownerOf(pkg) ?? []);
    return planner.choose(owners.map((edge) => ({ edge })));
  },
  // Later checks compare packages with "the installed Core", which only means something once.
  prerequisite: true,
  run(context) {
    const tree = context.installedTree();
    const copies = tree.named(CORE);
    if (copies.length < 2) return [];

    const resolved = tree.root.dependencies.find((e) => e.name === CORE)?.target;
    const kept = resolved ?? (copies[0] as InstalledPackage);
    const extras = copies.filter((c) => c !== kept);
    // The declarations that resolve to an extra copy: what brought each one in.
    const culprits = extras.flatMap((copy) =>
      [tree.root, ...tree.packages].flatMap((p) => p.dependencies.filter((e) => e.target === copy)),
    );
    const firstExtraPath = tree.pathsTo(extras[0] as InstalledPackage, 1)[0];
    const authored = firstExtraPath && context.manifest.dependency(firstExtraPath[0]?.name ?? "");

    let truncated = false;
    const dependencyPaths: DependencyPathFact[] = [kept, ...extras].flatMap((copy) => {
      const paths = tree.pathsTo(copy, MAX_PATHS_PER_COPY + 1);
      if (paths.length > MAX_PATHS_PER_COPY) truncated = true;
      return paths.slice(0, MAX_PATHS_PER_COPY).map((path) => ({
        path: pathLabels(path),
        installed: copy.version,
        required: path.at(-1)?.spec as string,
        directory: copy.relativeDir,
      }));
    });

    const more =
      extras.length === 1
        ? "1 more copy is installed"
        : `${extras.length} more copies are installed`;
    const diagnostic: Diagnostic = {
      code: DiagnosticCode.DuplicateCore,
      severity: "error",
      title: `${copies.length} copies of ${CORE} are installed, but an Application must resolve exactly one`,
      ...(authored ? { location: authored.location, declaration: authored.declaration } : {}),
      dependencyPaths,
      cause:
        `The Application resolves ${CORE} ${kept.version}, but ${more}: ${extras.map((c) => c.version).join(", ")}. ` +
        "Each copy is a separate module instance, so the Application would run with more than one Core." +
        (truncated
          ? ` Only the first ${MAX_PATHS_PER_COPY} dependency paths to each copy are listed.`
          : ""),
      fix: fixFor(tree, kept, extras, culprits),
    };
    return [diagnostic];
  },
};

/** Aligns or deduplicates whatever brought in each extra copy. Never offers a second Core. */
function fixFor(
  tree: InstalledTree,
  kept: InstalledPackage,
  extras: InstalledPackage[],
  culprits: DependencyEdge[],
): string {
  const keptSpec = tree.root.dependencies.find((e) => e.name === CORE && e.target === kept)?.spec;
  const steps = culprits.map((edge) => {
    if (edge.from === tree.root) {
      return `remove the Application's "${edge.name}" dependency, an alias of ${CORE}, and import ${CORE} instead`;
    }
    const declared = `"${edge.name}": "${edge.spec}"`;
    if (edge.target?.version === kept.version) {
      const override = keptSpec
        ? `, for example with "overrides": { "${CORE}": "${keptSpec}" } in the Application's package.json, which keeps every requirement because the versions are equal`
        : "";
      return `deduplicate ${edge.from.name}'s ${declared}${override}`;
    }
    return `upgrade ${edge.from.name} to a release whose "${edge.name}" dependency accepts ${kept.version} (it declares "${edge.spec}")`;
  });
  const all =
    steps.length <= 1 ? steps.join("") : `${steps.slice(0, -1).join("; ")}; and ${steps.at(-1)}`;
  // Moving the Application to the extra copies' one version also leaves one Core.
  const versions = new Set(extras.map((c) => c.version));
  const [other] = versions;
  const fromPackagesOnly = culprits.every((e) => e.from !== tree.root);
  const alternative =
    versions.size === 1 && other !== kept.version && fromPackagesOnly
      ? `, or change the Application's pins of Core, the compiler and the CLI to ${other}`
      : "";
  return `Make every package resolve the Application's ${CORE} ${kept.version}: ${all}${alternative}. Then run bun install.`;
}
