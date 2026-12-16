import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeJson } from "./fixture-workspace.ts";
export function writeFixturePackage(
  root: string,
  name: string,
  coreRange: string,
  failsOn: string[] = [],
): string {
  const dir = join(root, "src", name.replaceAll("/", "+"));
  mkdirSync(dir, { recursive: true });
  writeJson(join(dir, "package.json"), {
    name,
    version: "1.2.0",
    type: "module",
    peerDependencies: { "@onyx/core": coreRange },
    scripts: { test: "bun ./check-core.ts" },
  });
  writeFileSync(
    join(dir, "check-core.ts"),
    [
      'import core from "@onyx/core/package.json" with { type: "json" };',
      `if (${JSON.stringify(failsOn)}.includes(core.version)) {`,
      '  console.error("broken on Core", core.version);',
      "  process.exit(1);",
      "}",
      "",
    ].join("\n"),
  );
  return dir;
}
