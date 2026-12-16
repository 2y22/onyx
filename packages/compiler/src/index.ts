import manifest from "../package.json" with { type: "json" };

/** The exact version shared by Core, the compiler and the CLI. */
export const version: string = manifest.version;

export {
  type Check,
  type CheckContext,
  defaultChecks,
  type RunChecksOptions,
  type RunningCli,
  runChecks,
} from "./check.ts";
export { DiagnosticCode } from "./codes.ts";
export type { ApplicationManifest, DependencyPin } from "./manifest.ts";
export { TOOLCHAIN, toolchainCheck } from "./toolchain.ts";
