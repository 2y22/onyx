import type { Diagnostic, UpgradeChoice } from "@onyx/core";
import { DiagnosticCode } from "./codes.ts";
import { narrowedCoreRanges } from "./core-range-narrowing.ts";
import { coreRangesCheck } from "./core-ranges.ts";
import { duplicateCoreCheck } from "./duplicate-core.ts";
import { type EvidenceProblem, readEvidence } from "./evidence.ts";
import { type InstalledPackage, type InstalledTree, readInstalledTree } from "./installed-tree.ts";
import { type ApplicationManifest, MANIFEST_FILE, readManifest } from "./manifest.ts";
import { onyxDependenciesCheck } from "./onyx-dependencies.ts";
import { onyxPackages } from "./onyx-packages.ts";
import type { ReleaseSource } from "./registry.ts";
import { toolchainCheck } from "./toolchain.ts";
import { computeChoices, type Planner, planner } from "./upgrade-choices.ts";
import { type Compatibility, compatibilityVerdicts } from "./verdicts.ts";

/** The CLI that runs the checks, which may be the project's own or one from outside it. */
export interface RunningCli {
  version: string;
  /** Path of the running CLI's package.json. */
  manifestPath: string;
}

/** What every check reads. Later checks add the facts they need here. */
export interface CheckContext {
  projectDir: string;
  manifest: ApplicationManifest;
  cli: RunningCli;
  /** The installed dependency tree, read on first use and shared by every check. */
  installedTree(): InstalledTree;
}

export interface ChoiceContext extends CheckContext {
  planner(): Planner;
}

/** One step of `onyx check` and `onyx build`. */
export interface Check {
  name: string;
  /** When true, an error from this check stops every later check. */
  prerequisite: boolean;
  run(context: CheckContext): Diagnostic[];
  choices?(diagnostic: Diagnostic, context: ChoiceContext): Promise<UpgradeChoice[] | undefined>;
}

/**
 * The checks in the order they run. The toolchain check comes first: every later check
 * relies on the project-local Core, compiler and CLI being one exact version.
 */
export const defaultChecks: readonly Check[] = [
  toolchainCheck,
  duplicateCoreCheck,
  coreRangesCheck,
  onyxDependenciesCheck,
];

export interface RunChecksOptions {
  cli: RunningCli;
  checks?: readonly Check[];
}

export interface CheckWithChoicesOptions extends RunChecksOptions {
  releases: ReleaseSource;
}

/** What `onyx check` found: its diagnostics, and a verdict for every relationship it validated. */
export interface CheckResult {
  diagnostics: Diagnostic[];
  /** Missing when a prerequisite check failed, or the manifest can't be read, so nothing was validated. */
  compatibility?: Compatibility;
}

/** Runs the checks of `onyx check` against the Application in `projectDir`. Never changes it. */
export function checkApplication(projectDir: string, options: RunChecksOptions): CheckResult {
  const { found, verdicts } = run(projectDir, options);
  const compatibility = verdicts?.();
  return { diagnostics: found.map((f) => f.diagnostic), ...(compatibility && { compatibility }) };
}

/** The diagnostics of `checkApplication` alone. */
export function runChecks(projectDir: string, options: RunChecksOptions): Diagnostic[] {
  return checkApplication(projectDir, options).diagnostics;
}

export async function checkWithChoices(
  projectDir: string,
  options: CheckWithChoicesOptions,
): Promise<CheckResult> {
  const { context, found, verdicts } = run(projectDir, options);
  const narrowed =
    context && verdicts && (options.checks ?? defaultChecks).includes(coreRangesCheck)
      ? await narrowedCoreRanges(context.installedTree(), options.releases)
      : new Map<InstalledPackage, Diagnostic>();
  for (const diagnostic of narrowed.values()) found.push({ check: coreRangesCheck, diagnostic });
  const compatibility = verdicts?.(narrowed);
  let engine: Planner | undefined;
  const choiceContext = context && {
    ...context,
    planner: () => {
      engine ??= planner(context.installedTree(), options.releases);
      return engine;
    },
  };
  const diagnostics: Diagnostic[] = [];
  for (const { check, diagnostic } of found) {
    const offer = choiceContext && check?.choices;
    if (!offer) {
      diagnostics.push(diagnostic);
      continue;
    }
    let offered = false;
    const choices = await computeChoices(async () => {
      const computed = await offer(diagnostic, choiceContext);
      offered = computed !== undefined;
      return computed ?? [];
    });
    diagnostics.push(
      offered || choices.status === "unavailable" ? { ...diagnostic, choices } : diagnostic,
    );
  }
  return { diagnostics, ...(compatibility && { compatibility }) };
}

interface Found {
  check?: Check;
  diagnostic: Diagnostic;
}

function run(
  projectDir: string,
  options: RunChecksOptions,
): {
  context?: CheckContext;
  found: Found[];
  verdicts?: (narrowed?: ReadonlyMap<InstalledPackage, Diagnostic>) => Compatibility;
} {
  let manifest: ApplicationManifest;
  try {
    manifest = readManifest(projectDir);
  } catch (error) {
    return { found: [{ diagnostic: unreadableManifest(error) }] };
  }
  let tree: InstalledTree | undefined;
  const context: CheckContext = {
    projectDir,
    manifest,
    cli: options.cli,
    installedTree: () => {
      tree ??= readInstalledTree(projectDir);
      return tree;
    },
  };
  const found: Found[] = [];
  for (const check of options.checks ?? defaultChecks) {
    const diagnostics = check.run(context);
    found.push(...diagnostics.map((diagnostic) => ({ check, diagnostic })));
    if (check.prerequisite && diagnostics.some((d) => d.severity === "error")) {
      return { context, found };
    }
  }
  const installed = context.installedTree();
  const evidence = readEvidence(installed, onyxPackages(installed));
  found.push(...evidence.problems.map((p) => ({ diagnostic: unreadableEvidence(p) })));
  return {
    context,
    found,
    verdicts: (narrowed) => compatibilityVerdicts(installed, evidence, Bun.version, narrowed),
  };
}

/** Evidence that can't be read counts as none, so it warns and never fails the check. */
function unreadableEvidence(problem: EvidenceProblem): Diagnostic {
  return {
    code: DiagnosticCode.UnreadableEvidence,
    severity: "warning",
    title: `Compatibility evidence in ${problem.file} was not read`,
    location: { file: problem.file, line: 1, column: 1 },
    cause: `The evidence was set aside because ${problem.cause}. The combinations it describes are reported as untested.`,
    fix: "Install a release of the package whose evidence follows docs/evidence.md, or ask its maintainers to fix the file. Nothing else needs to change.",
  };
}

function unreadableManifest(error: unknown): Diagnostic {
  return {
    code: DiagnosticCode.UnreadableManifest,
    severity: "error",
    title: `The Application's ${MANIFEST_FILE} cannot be read`,
    location: { file: MANIFEST_FILE, line: 1, column: 1 },
    cause: error instanceof Error ? error.message : String(error),
    fix: `Run onyx in the Application's directory, next to a valid ${MANIFEST_FILE}.`,
  };
}
