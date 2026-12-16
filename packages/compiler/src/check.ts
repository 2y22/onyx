import type { Diagnostic, UpgradeChoice } from "@onyx/core";
import { DiagnosticCode } from "./codes.ts";
import { coreRangesCheck } from "./core-ranges.ts";
import { duplicateCoreCheck } from "./duplicate-core.ts";
import { type InstalledTree, readInstalledTree } from "./installed-tree.ts";
import { type ApplicationManifest, MANIFEST_FILE, readManifest } from "./manifest.ts";
import { onyxDependenciesCheck } from "./onyx-dependencies.ts";
import type { ReleaseSource } from "./registry.ts";
import { toolchainCheck } from "./toolchain.ts";
import { computeChoices, type Planner, planner } from "./upgrade-choices.ts";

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

/** Runs the checks of `onyx check` against the Application in `projectDir`. Never changes it. */
export function runChecks(projectDir: string, options: RunChecksOptions): Diagnostic[] {
  return run(projectDir, options).diagnostics.map(([, d]) => d);
}

export async function checkWithChoices(
  projectDir: string,
  options: CheckWithChoicesOptions,
): Promise<Diagnostic[]> {
  const { context, diagnostics } = run(projectDir, options);
  if (!context) return diagnostics.map(([, d]) => d);
  let engine: Planner | undefined;
  const choiceContext: ChoiceContext = {
    ...context,
    planner: () => {
      engine ??= planner(context.installedTree(), options.releases);
      return engine;
    },
  };
  const result: Diagnostic[] = [];
  for (const [check, diagnostic] of diagnostics) {
    let found: UpgradeChoice[] | undefined;
    const choices = await computeChoices(async () => {
      found = await check?.choices?.(diagnostic, choiceContext);
      return found ?? [];
    });
    result.push(
      choices.status === "unavailable" || found ? { ...diagnostic, choices } : diagnostic,
    );
  }
  return result;
}

function run(projectDir: string, options: RunChecksOptions) {
  let manifest: ApplicationManifest;
  try {
    manifest = readManifest(projectDir);
  } catch (error) {
    return { context: undefined, diagnostics: [[undefined, unreadableManifest(error)]] as const };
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
  const diagnostics: [Check | undefined, Diagnostic][] = [];
  for (const check of options.checks ?? defaultChecks) {
    const found = check.run(context);
    diagnostics.push(...found.map((d): [Check, Diagnostic] => [check, d]));
    if (check.prerequisite && found.some((d) => d.severity === "error")) break;
  }
  return { context, diagnostics };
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
