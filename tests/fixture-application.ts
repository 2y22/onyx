import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { writeJson } from "./fixture-workspace.ts";

export const TOOLCHAIN = {
  core: "@onyx/core",
  compiler: "@onyx/compiler",
  cli: "@onyx/cli",
} as const;
export type Tool = keyof typeof TOOLCHAIN;

export const repoRoot = join(import.meta.dir, "..");
export const repoPackage = (tool: Tool) => join(repoRoot, "packages", tool);

/**
 * How one tool is installed in a fixture Application: a version writes a bare manifest at
 * `node_modules/<name>`, "repo" links the repository's own package there, and null leaves it out.
 */
export type Install = string | "repo" | null;

export interface ApplicationSpec {
  /** The specs written to the Application's manifest; null leaves the tool undeclared. */
  pins: Record<Tool, string | null>;
  installed: Record<Tool, Install>;
}

/** Same exact version pinned and installed for all three tools. */
export function pinnedApplication(version: string): ApplicationSpec {
  return {
    pins: { core: version, compiler: version, cli: version },
    installed: { core: version, compiler: version, cli: version },
  };
}

/**
 * Writes the Application's package.json with Core under dependencies and the tools under
 * devDependencies, one entry per line, as `bun add` writes them.
 */
export function writeApplication(dir: string, spec: ApplicationSpec): void {
  const deps = (tools: Tool[]) =>
    Object.fromEntries(
      tools.flatMap((t) => (spec.pins[t] === null ? [] : [[TOOLCHAIN[t], spec.pins[t]]])),
    );
  writeJson(join(dir, "package.json"), {
    name: "fixture-application",
    private: true,
    type: "module",
    dependencies: deps(["core"]),
    devDependencies: deps(["compiler", "cli"]),
  });
  mkdirSync(join(dir, "node_modules", "@onyx"), { recursive: true });
  for (const tool of Object.keys(TOOLCHAIN) as Tool[]) {
    const install = spec.installed[tool];
    const target = join(dir, "node_modules", TOOLCHAIN[tool]);
    if (install === "repo") {
      symlinkSync(repoPackage(tool), target, "dir");
    } else if (install !== null) {
      mkdirSync(target);
      writeJson(join(target, "package.json"), { name: TOOLCHAIN[tool], version: install });
    }
  }
}
