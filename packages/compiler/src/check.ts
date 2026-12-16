import type { Diagnostic } from "@onyx/core";
import { DiagnosticCode } from "./codes.ts";
import { coreRangesCheck } from "./core-ranges.ts";
import { duplicateCoreCheck } from "./duplicate-core.ts";
import { type InstalledTree, readInstalledTree } from "./installed-tree.ts";
import { type ApplicationManifest, MANIFEST_FILE, readManifest } from "./manifest.ts";
import { onyxDependenciesCheck } from "./onyx-dependencies.ts";
import { toolchainCheck } from "./toolchain.ts";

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

/** Runs the checks of `onyx check` against the Application in `projectDir`. Never changes it. */
export function runChecks(projectDir: string, options: RunChecksOptions): Diagnostic[] {
  let manifest: ApplicationManifest;
  try {
    manifest = readManifest(projectDir);
  } catch (error) {
    return [unreadableManifest(error)];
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
    if (check.prerequisite && found.some((d) => d.severity === "error")) break;
  }
  return diagnostics;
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
