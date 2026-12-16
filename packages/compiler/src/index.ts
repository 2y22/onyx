import manifest from "../package.json" with { type: "json" };

/** The exact version shared by Core, the compiler and the CLI. */
export const version: string = manifest.version;

export {
  type Check,
  type CheckContext,
  type CheckWithChoicesOptions,
  type ChoiceContext,
  checkWithChoices,
  defaultChecks,
  type RunChecksOptions,
  type RunningCli,
  runChecks,
} from "./check.ts";
export { DiagnosticCode } from "./codes.ts";
export { coreRangesCheck, isBounded } from "./core-ranges.ts";
export { duplicateCoreCheck } from "./duplicate-core.ts";
export {
  type DependencyEdge,
  type DependencyKind,
  type DependencyPath,
  type InstalledPackage,
  type InstalledTree,
  pathLabels,
  readInstalledTree,
} from "./installed-tree.ts";
export type { ApplicationManifest, DependencyPin } from "./manifest.ts";
export { onyxDependenciesCheck } from "./onyx-dependencies.ts";
export {
  PUBLIC_REGISTRY,
  type RegistryConfig,
  type RegistryEndpoint,
  type RegistryOptions,
  RegistryUnavailable,
  type Release,
  type ReleaseSource,
  readRegistryConfig,
  registryReleases,
} from "./registry.ts";
export { TOOLCHAIN, toolchainCheck } from "./toolchain.ts";
export { type Planner, planner } from "./upgrade-choices.ts";
