export interface SourceLocation {
  file: string;
  line: number;
  column: number;
}

export interface VersionFact {
  package: string;
  installed?: string;
  required?: string;
}

export interface DependencyPathFact {
  path: string[];
  installed?: string;
  required?: string;
  directory?: string;
}

export type Severity = "error" | "warning";

export interface PackageChange {
  package: string;
  from?: string;
  to?: string;
}

export interface UpgradeChoice {
  kind: "individual" | "coordinated" | "replace";
  older: boolean;
  title: string;
  changes: PackageChange[];
}

export type UpgradeChoices =
  { status: "computed"; choices: UpgradeChoice[] } | { status: "unavailable"; reason: string };

export interface Diagnostic {
  code: string;
  severity: Severity;
  title: string;
  location?: SourceLocation;
  declaration?: string;
  path?: string[];
  versions?: VersionFact[];
  dependencyPaths?: DependencyPathFact[];
  cause: string;
  fix: string;
  choices?: UpgradeChoices;
}

export const DIAGNOSTIC_SCHEMA_VERSION = 1;

export interface DiagnosticReport {
  schema: "onyx.diagnostics";
  schemaVersion: typeof DIAGNOSTIC_SCHEMA_VERSION;
  command: string;
  ok: boolean;
  diagnostics: Diagnostic[];
}

export function diagnosticReport(command: string, diagnostics: Diagnostic[]): DiagnosticReport {
  return {
    schema: "onyx.diagnostics",
    schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
    command,
    ok: !diagnostics.some((d) => d.severity === "error"),
    diagnostics,
  };
}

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
    ];
    lines.push(`  ${v.package}: ${parts.join(", ")}`);
  }
  for (const p of d.dependencyPaths ?? []) {
    const facts = [
      p.installed === undefined ? "not installed" : `installed ${p.installed}`,
      ...(p.required === undefined ? [] : [`required ${p.required}`]),
    ].join(", ");
    const at = p.directory === undefined ? "" : ` at ${p.directory}`;
    lines.push(`  via ${p.path.join(" → ")}: ${facts}${at}`);
  }
  lines.push(`  cause: ${d.cause}`, `  fix: ${d.fix}`, ...renderChoices(d.choices));
  return `${lines.join("\n")}\n`;
}

function renderChoices(choices: UpgradeChoices | undefined): string[] {
  if (!choices) return [];
  if (choices.status === "unavailable") return [`  choices unavailable: ${choices.reason}`];
  if (choices.choices.length === 0) return ["  choices: no published release resolves this"];
  return choices.choices.map((c) => {
    const label = c.older ? `${c.kind}, older release` : c.kind;
    const changes = c.changes
      .map((p) => `${p.package} ${p.from ?? "not installed"} → ${p.to ?? "removed"}`)
      .join("; ");
    return `  choice (${label}): ${c.title} [${changes}]`;
  });
}
