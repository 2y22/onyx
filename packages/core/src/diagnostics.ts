// The framework diagnostic foundation. Every Onyx command reports problems as these values,
// rendered for people by `renderDiagnostics` and for machines by `diagnosticReport`.
// It depends on nothing, so framework diagnostics never need an observability package.

/** Where the problem was authored. Lines and columns are 1-based; `file` is relative to the project root. */
export interface SourceLocation {
  file: string;
  line: number;
  column: number;
}

/** The installed and required versions of one package, where they matter to the problem. */
export interface VersionFact {
  package: string;
  installed?: string;
  required?: string;
  /** The dependency path this fact belongs to, when a diagnostic spans more than one. */
  path?: string[];
}

export type Severity = "error" | "warning";

export interface Diagnostic {
  /** Stable code, `ONYX` and four digits. Never reused for a different problem. */
  code: string;
  severity: Severity;
  /** One line that names the problem. */
  title: string;
  location?: SourceLocation;
  /** The authored text responsible for the problem, as written. */
  declaration?: string;
  /** The affected dependency path, from the Application to the package at fault. */
  path?: string[];
  versions?: VersionFact[];
  cause: string;
  /** A concrete change that resolves the problem. */
  fix: string;
}

/** Bumped only when a change to this shape could break a consumer of the JSON. */
export const DIAGNOSTIC_SCHEMA_VERSION = 1;

export interface DiagnosticReport {
  schema: "onyx.diagnostics";
  schemaVersion: typeof DIAGNOSTIC_SCHEMA_VERSION;
  command: string;
  ok: boolean;
  diagnostics: Diagnostic[];
}

/** The machine-readable form of a command's diagnostics, for `--json`. */
export function diagnosticReport(command: string, diagnostics: Diagnostic[]): DiagnosticReport {
  return {
    schema: "onyx.diagnostics",
    schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
    command,
    ok: !diagnostics.some((d) => d.severity === "error"),
    diagnostics,
  };
}

/** The human-readable form of diagnostics. It carries every fact the JSON carries. */
export function renderDiagnostics(diagnostics: Diagnostic[]): string {
  return diagnostics.map(renderDiagnostic).join("\n");
}

function renderDiagnostic(d: Diagnostic): string {
  const lines = [`${d.severity} ${d.code} · ${d.title}`];
  if (d.location) lines.push(`  at ${d.location.file}:${d.location.line}:${d.location.column}`);
  if (d.declaration) lines.push(`  declared by ${d.declaration}`);
  if (d.path?.length) lines.push(`  path ${d.path.join(" → ")}`);
  for (const v of d.versions ?? []) {
    const parts = [
      v.installed === undefined ? "not installed" : `installed ${v.installed}`,
      ...(v.required === undefined ? [] : [`required ${v.required}`]),
      ...(v.path?.length ? [`via ${v.path.join(" → ")}`] : []),
    ];
    lines.push(`  ${v.package}: ${parts.join(", ")}`);
  }
  lines.push(`  cause: ${d.cause}`, `  fix: ${d.fix}`);
  return `${lines.join("\n")}\n`;
}
