import type { Diagnostic } from "@onyx/core";
import { DiagnosticCode } from "./codes.ts";
import { coreRangesCheck } from "./core-ranges.ts";
import { duplicateCoreCheck } from "./duplicate-core.ts";
import { type EvidenceProblem, readEvidence } from "./evidence.ts";
import { type InstalledTree, readInstalledTree } from "./installed-tree.ts";
import { type ApplicationManifest, MANIFEST_FILE, readManifest } from "./manifest.ts";
import { onyxDependenciesCheck } from "./onyx-dependencies.ts";
import { onyxPackages } from "./onyx-packages.ts";
import { toolchainCheck } from "./toolchain.ts";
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

/** One step of `onyx check` and `onyx build`. */
export interface Check {
  name: string;
  /** When true, an error from this check stops every later check. */
  prerequisite: boolean;
  run(context: CheckContext): Diagnostic[];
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

/** What `onyx check` found: its diagnostics, and a verdict for every relationship it validated. */
export interface CheckResult {
  diagnostics: Diagnostic[];
  /** Missing when a prerequisite check failed, or the manifest can't be read, so nothing was validated. */
  compatibility?: Compatibility;
}

/** Runs the checks of `onyx check` against the Application in `projectDir`. Never changes it. */
export function checkApplication(projectDir: string, options: RunChecksOptions): CheckResult {
  let manifest: ApplicationManifest;
  try {
    manifest = readManifest(projectDir);
  } catch (error) {
    return { diagnostics: [unreadableManifest(error)] };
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
  const diagnostics: Diagnostic[] = [];
  for (const check of options.checks ?? defaultChecks) {
    const found = check.run(context);
    diagnostics.push(...found);
    if (check.prerequisite && found.some((d) => d.severity === "error")) return { diagnostics };
  }
  const installed = context.installedTree();
  const evidence = readEvidence(installed, onyxPackages(installed));
  diagnostics.push(...evidence.problems.map(unreadableEvidence));
  return { diagnostics, compatibility: compatibilityVerdicts(installed, evidence, Bun.version) };
}

/** The diagnostics of `checkApplication` alone. */
export function runChecks(projectDir: string, options: RunChecksOptions): Diagnostic[] {
  return checkApplication(projectDir, options).diagnostics;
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
