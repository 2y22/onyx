import manifest from "../package.json" with { type: "json" };

/** The exact version shared by Core, the compiler and the CLI. */
export const version: string = manifest.version;

export {
  type DependencyPathFact,
  DIAGNOSTIC_SCHEMA_VERSION,
  type Diagnostic,
  type DiagnosticReport,
  diagnosticReport,
  type PackageChange,
  renderDiagnostics,
  type Severity,
  type SourceLocation,
  type UpgradeChoice,
  type UpgradeChoices,
  type VersionFact,
} from "./diagnostics.ts";
