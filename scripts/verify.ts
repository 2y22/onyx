// The definition of green: `bun run verify` locally, and the only step CI runs.
// Starts from a clean install with the frozen lockfile, then checks, lints, type-checks and tests.
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const bun = process.execPath;

const steps: [string, string[]][] = [
  ["clean install with the frozen lockfile", [bun, "install", "--frozen-lockfile"]],
  ["lockstep check", [bun, "run", "check:workspace"]],
  ["package boundaries check", [bun, "run", "check:boundaries"]],
  ["lint and format", [bun, "run", "lint"]],
  ["type-check", [bun, "run", "typecheck"]],
  ["tests", [bun, "test"]],
];

rmSync(join(root, "node_modules"), { recursive: true, force: true });
for (const dir of readdirSync(join(root, "packages"))) {
  rmSync(join(root, "packages", dir, "node_modules"), { recursive: true, force: true });
}

for (const [label, cmd] of steps) {
  console.log(`\n▶ ${label}: ${cmd.slice(1).join(" ")}`);
  const { exitCode } = Bun.spawnSync(cmd, { cwd: root, stdio: ["inherit", "inherit", "inherit"] });
  if (exitCode !== 0) {
    console.error(`\n✖ verify failed at "${label}" (exit ${exitCode}).`);
    process.exit(exitCode || 1);
  }
}
console.log("\n✔ verify passed.");
