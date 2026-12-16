import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { Diagnostic, UpgradeChoice, VersionFact } from "@onyx/core";
import semver from "semver";
import type { Check, CheckContext, ChoiceContext } from "./check.ts";
import { DiagnosticCode } from "./codes.ts";
import type { DependencyPin } from "./manifest.ts";

/** Core, the compiler and the CLI, which an Application pins to one exact version. */
export const TOOLCHAIN = [
  { name: "@onyx/core", kind: "dependencies" },
  { name: "@onyx/compiler", kind: "devDependencies" },
  { name: "@onyx/cli", kind: "devDependencies" },
] as const;

const CLI = "@onyx/cli";
const LOCAL_CLI_COMMAND = "bunx onyx check";

interface Tool {
  name: string;
  kind: DependencyPin["kind"];
  pin: DependencyPin | undefined;
  /** The exact version pinned, if the pin is exact. */
  exact: string | undefined;
  installed: string | undefined;
}

/**
 * Validates the project-local toolchain: Core, the compiler and the CLI pinned to one exact
 * version, installed at that version, and run through the project's own CLI. It reports, and
 * never re-pins, installs or substitutes a version.
 */
export const toolchainCheck: Check = {
  name: "toolchain",
  prerequisite: true,
  choices: lockstepChoices,
  run(context) {
    const tools = toolsOf(context);
    const foreign = foreignCli(context, tools);
    // A foreign CLI at another version would judge the project by rules it doesn't pin.
    if (foreign) return [foreign];
    return [...pinProblems(context, tools), ...installProblems(context, tools)];
  },
};

const MISMATCHES: readonly string[] = [
  DiagnosticCode.InexactPin,
  DiagnosticCode.PinsDisagree,
  DiagnosticCode.StaleTools,
  DiagnosticCode.InstallDiffersFromPin,
];

async function lockstepChoices(
  diagnostic: Diagnostic,
  context: ChoiceContext,
): Promise<UpgradeChoice[] | undefined> {
  if (!MISMATCHES.includes(diagnostic.code)) return undefined;
  const tools = toolsOf(context);
  const planner = context.planner();
  const published = await planner.toolchainVersions();
  const core = tools[0] as Tool;
  const reference = core.exact ?? core.installed;
  const candidates = new Set(
    [published.at(-1), ...tools.flatMap((t) => [t.exact, t.installed])].filter(
      (v): v is string => v !== undefined && published.includes(v),
    ),
  );
  const fitting: string[] = [];
  for (const version of candidates) if (await planner.fits(version)) fitting.push(version);
  return fitting.sort(semver.rcompare).map((version) => ({
    kind: "coordinated",
    older:
      reference !== undefined && semver.valid(reference) !== null && semver.lt(version, reference),
    title: `Pin Core, the compiler and the CLI exactly to ${version}, then run bun install`,
    changes: tools.flatMap((tool) => {
      const from = tool.pin?.spec === version ? tool.installed : (tool.pin?.spec ?? tool.installed);
      return from === version
        ? []
        : [{ package: tool.name, ...(from ? { from } : {}), to: version }];
    }),
  }));
}

function toolsOf(context: CheckContext): Tool[] {
  return TOOLCHAIN.map(({ name, kind }) => {
    const pin = context.manifest.dependency(name);
    return {
      name,
      kind,
      pin,
      exact: pin && isExact(pin.spec) ? pin.spec : undefined,
      installed: installedVersion(context.projectDir, name),
    };
  });
}

function pinProblems(context: CheckContext, tools: Tool[]): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const tool of tools) {
    if (!tool.pin) {
      const version = tool.installed ?? agreedVersion(tools) ?? "<version>";
      diagnostics.push({
        ...base(context, tool),
        code: DiagnosticCode.MissingPin,
        title: `${tool.name} is not declared`,
        location: context.manifest.sectionLocation(tool.kind),
        versions: [versionFact(tool, "an exact version")],
        cause: `The Application must pin Core, the compiler and the CLI to one exact version, but its ${tool.kind} has no ${tool.name}.`,
        fix: `Add "${tool.name}": "${version}" to ${tool.kind}, then run bun install.`,
      });
    } else if (!tool.exact) {
      const version = exactFrom(tool) ?? "<version>";
      diagnostics.push({
        ...base(context, tool),
        code: DiagnosticCode.InexactPin,
        title: `${tool.name} is pinned to "${tool.pin.spec}", not an exact version`,
        versions: [versionFact(tool, "an exact version")],
        cause:
          "Core, the compiler and the CLI must share one exact version, so a range, tag or other specifier is never accepted.",
        fix: `Change the pin to "${tool.name}": "${version}", then run bun install.`,
      });
    }
  }
  const exact = tools.filter((t) => t.exact);
  if (exact.length === tools.length && new Set(exact.map((t) => t.exact)).size > 1) {
    const core = tools[0] as Tool;
    const odd = tools.find((t) => t.exact !== core.exact) as Tool;
    diagnostics.push({
      ...base(context, odd),
      code: DiagnosticCode.PinsDisagree,
      title: "Core, the compiler and the CLI are pinned to different versions",
      versions: tools.map((t) => versionFact(t, t.exact)),
      cause: `${odd.name} is pinned to ${odd.exact}, but Core is pinned to ${core.exact}. The three release together and must be pinned to one exact version.`,
      fix: `Pin all three to one version, for example "${odd.name}": "${core.exact}", then run bun install.`,
    });
  }
  return diagnostics;
}

function installProblems(context: CheckContext, tools: Tool[]): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const pinned = tools.filter((t) => t.pin);
  for (const tool of pinned.filter((t) => t.installed === undefined)) {
    diagnostics.push({
      ...base(context, tool),
      code: DiagnosticCode.NotInstalled,
      title: `${tool.name} is not installed`,
      versions: [versionFact(tool, tool.pin?.spec)],
      cause: `The manifest declares ${tool.name}, but node_modules has no ${tool.name}.`,
      fix: "Run bun install.",
    });
  }
  const installed = tools.filter((t) => t.installed !== undefined);
  const required = agreedPin(tools);
  if (new Set(installed.map((t) => t.installed)).size > 1) {
    const core = installed[0] as Tool;
    const odd = installed.find((t) => t.installed !== core.installed) as Tool;
    diagnostics.push({
      ...base(context, odd),
      code: DiagnosticCode.StaleTools,
      title: "The installed Core, compiler and CLI are different versions",
      versions: tools.map((t) => versionFact(t, t.exact ?? t.pin?.spec)),
      cause: `${odd.name} ${odd.installed} is installed next to ${core.name} ${core.installed}. The three release together and only work at one exact version.`,
      fix: required
        ? `Run bun install so that all three install at the pinned ${required}.`
        : "Pin all three to one exact version, then run bun install.",
    });
  } else if (required) {
    for (const tool of installed.filter((t) => t.installed !== required)) {
      diagnostics.push({
        ...base(context, tool),
        code: DiagnosticCode.InstallDiffersFromPin,
        title: `${tool.name} ${tool.installed} is installed, but ${required} is pinned`,
        versions: [versionFact(tool, required)],
        cause: `The manifest pins ${tool.name} to ${required}, but node_modules holds ${tool.installed}.`,
        fix: `Run bun install to install the pinned ${required}. To move to ${tool.installed} instead, change the pins of all three to "${tool.installed}".`,
      });
    }
  }
  return diagnostics;
}

/**
 * The CLI is project-local when it is the package the project's install resolves to. A CLI from
 * elsewhere, such as a global install, may check only at the version the project pins.
 */
function foreignCli(context: CheckContext, tools: Tool[]): Diagnostic | undefined {
  const local = join(context.projectDir, "node_modules", CLI, "package.json");
  if (realpathOrSelf(context.cli.manifestPath) === realpathOrSelf(local)) return undefined;
  const cli = tools.find((t) => t.name === CLI) as Tool;
  if (cli.exact === context.cli.version) return undefined;
  return {
    ...base(context, cli),
    code: DiagnosticCode.ForeignCli,
    title: `This onyx ${context.cli.version} runs from outside the project, which pins ${cli.pin ? `"${cli.pin.spec}"` : "no CLI"}`,
    location: cli.pin?.location ?? context.manifest.sectionLocation(cli.kind),
    versions: [
      {
        package: `${CLI} (running)`,
        installed: context.cli.version,
        required: cli.exact ?? cli.pin?.spec ?? "an exact version",
      },
      versionFact(cli, cli.exact ?? cli.pin?.spec),
    ],
    cause: `The running CLI is ${context.cli.manifestPath}, not the project's own CLI. It refuses to check, because only the CLI the project pins knows that version's rules.`,
    fix: `Run the project-local CLI from the project directory: ${LOCAL_CLI_COMMAND} (or ./node_modules/.bin/onyx check). If ${CLI} is not installed yet, run bun install first.`,
  };
}

function base(context: CheckContext, tool: Tool) {
  return {
    severity: "error" as const,
    location: tool.pin?.location,
    declaration: tool.pin?.declaration,
    path: [context.manifest.name, tool.name],
  };
}

function versionFact(tool: Tool, required: string | undefined): VersionFact {
  return {
    package: tool.name,
    ...(tool.installed === undefined ? {} : { installed: tool.installed }),
    ...(required === undefined ? {} : { required }),
  };
}

/** The one exact version all three pins agree on, if they do. */
function agreedPin(tools: Tool[]): string | undefined {
  const versions = new Set(tools.map((t) => t.exact));
  const [only] = versions;
  return versions.size === 1 ? only : undefined;
}

/** The one version all three pins or installs agree on, to suggest for a missing pin. */
function agreedVersion(tools: Tool[]): string | undefined {
  const versions = new Set(tools.flatMap((t) => t.exact ?? t.installed ?? []));
  const [only] = versions;
  return versions.size === 1 ? only : undefined;
}

/** A suggestion for an inexact pin: the version installed, if it satisfies the authored spec. */
function exactFrom(tool: Tool): string | undefined {
  const { installed, pin } = tool;
  if (!installed || !pin) return undefined;
  return semver.validRange(pin.spec) && semver.satisfies(installed, pin.spec)
    ? installed
    : undefined;
}

function isExact(spec: string): boolean {
  return semver.valid(spec) === spec;
}

function installedVersion(projectDir: string, name: string): string | undefined {
  try {
    const manifest = JSON.parse(
      readFileSync(join(projectDir, "node_modules", name, "package.json"), "utf8"),
    );
    return typeof manifest.version === "string" ? manifest.version : undefined;
  } catch {
    return undefined;
  }
}

function realpathOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
