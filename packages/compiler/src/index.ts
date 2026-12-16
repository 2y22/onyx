import manifest from "../package.json" with { type: "json" };

/** The exact version shared by Core, the compiler and the CLI. */
export const version: string = manifest.version;

export {
  type Check,
  type CheckContext,
  type CheckResult,
  type CheckWithChoicesOptions,
  type ChoiceContext,
  checkApplication,
  checkWithChoices,
  defaultChecks,
  type RunChecksOptions,
  type RunningCli,
  runChecks,
} from "./check.ts";
export { DiagnosticCode } from "./codes.ts";
export { checkPackageRelease } from "./conformance.ts";
export { checkCoreRangeNarrowing } from "./core-range-narrowing.ts";
export { coreRangesCheck, isBounded } from "./core-ranges.ts";
export { duplicateCoreCheck } from "./duplicate-core.ts";
export {
  type EcosystemSnapshot,
  EVIDENCE_FILE,
  EVIDENCE_SCHEMA_VERSION,
  type EvidenceFile,
  type EvidenceRecord,
  type EvidenceSource,
  parseEvidence,
  recordEvidence,
  releaseSnapshot,
} from "./evidence.ts";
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
export { hasPrereleaseConsent, satisfiesWithConsent } from "./onyx-packages.ts";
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
export {
  type CandidateResult,
  type Combination,
  type CombinationResult,
  type MatrixOptions,
  type MatrixResult,
  selectCombinations,
  testCoordinatedRelease,
  testCoreCandidate,
  testRelease,
} from "./release-matrix.ts";
export { CLI, COMPILER, CORE, TOOLCHAIN, toolchainCheck } from "./toolchain.ts";
export { upgrade } from "./upgrade.ts";
export { type Planner, planner } from "./upgrade-choices.ts";
export {
  type Compatibility,
  type EvidenceCitation,
  type Relationship,
  renderCompatibility,
  type SnapshotComparison,
  summarizeCompatibility,
  type Verdict,
} from "./verdicts.ts";
