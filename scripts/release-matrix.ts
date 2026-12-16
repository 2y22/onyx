import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type MatrixOptions,
  type MatrixResult,
  readRegistryConfig,
  recordEvidence,
  registryReleases,
  testCoordinatedRelease,
  testCoreCandidate,
  testRelease,
} from "../packages/compiler/src/index.ts";

const USAGE = `Usage:
  bun run release:matrix coordinated <version> [--run <id>]
  bun run release:matrix package <dir> [--evidence <file>] [--run <id>]
  bun run release:matrix core-candidate <version> [<dir>...] [--evidence <file>] [--run <id>]`;

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

const { flags, positional } = parseArgs(process.argv.slice(2));
const [trigger, ...subjects] = positional;
const root = trigger === "coordinated" ? process.cwd() : join(import.meta.dir, "..");
const evidence = resolve(flags.evidence ?? join(root, "packages/compiler/onyx-evidence.json"));
const run = flags.run ?? githubRun() ?? fail(`Name the run with --run <id>.\n${USAGE}`);
const options: MatrixOptions = {
  releases: registryReleases(readRegistryConfig(process.cwd())),
  env: process.env,
  run,
  source: "onyx-verification",
};

if (trigger === "coordinated" && subjects.length === 1 && !flags.evidence) {
  const snapshot = await testCoordinatedRelease(
    root,
    subjects[0] as string,
    workspaceOnyxPackages(),
    options,
  );
  recordEvidence(evidence, [], snapshot);
  const path = join(root, "packages/compiler/package.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  manifest.onyx = { ...manifest.onyx, snapshot };
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Recorded Ecosystem Snapshot ${snapshot.core} in ${evidence}`);
  process.exit(0);
}

let results: MatrixResult[];
let blocked: string[];
let subject: string;
if (trigger === "package" && subjects.length === 1) {
  const result = await testRelease(resolve(subjects[0] as string), options);
  results = [result];
  blocked = result.blocked;
  subject = `${result.package} ${result.version}`;
} else if (trigger === "core-candidate" && subjects.length >= 1) {
  const [core, ...dirs] = subjects as [string, ...string[]];
  const result = await testCoreCandidate(
    core,
    (dirs.length > 0 ? dirs : workspaceOnyxPackages()).map((dir) => resolve(dir)),
    options,
  );
  results = result.packages;
  blocked = result.blocked;
  subject = `Core ${core}`;
} else {
  fail(USAGE);
}

for (const result of results) {
  if (result.combinations.length === 0)
    console.log(`${result.package} ${result.version}: no combination to test.`);
  for (const c of result.combinations) {
    console.log(
      `${c.status.padEnd(8)} ${result.package} ${result.version} with Core ${c.core}, compiler ${c.compiler}, CLI ${c.cli} on Bun ${result.bun} (${c.roles.join(", ")})${c.reason ? `: ${c.reason}` : ""}`,
    );
  }
}
const records = results.flatMap((r) => r.records);
recordEvidence(evidence, records);
console.log(`Recorded ${records.length} combinations in ${evidence}.`);
if (blocked.length > 0) {
  for (const line of blocked) console.error(`release blocked: ${line}`);
  process.exit(1);
}
console.log(`${subject} may be released.`);
function workspaceOnyxPackages(): string[] {
  return readdirSync(join(root, "packages"))
    .map((dir) => join(root, "packages", dir))
    .filter((dir) => {
      const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      return typeof manifest.peerDependencies?.["@onyx/core"] === "string";
    });
}

function githubRun(): string | undefined {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT } = process.env;
  if (!GITHUB_SERVER_URL || !GITHUB_REPOSITORY || !GITHUB_RUN_ID) return undefined;
  const attempt = GITHUB_RUN_ATTEMPT ? `/attempts/${GITHUB_RUN_ATTEMPT}` : "";
  return `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}${attempt}`;
}

function parseArgs(args: string[]): { flags: Record<string, string>; positional: string[] } {
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--evidence" || arg === "--run") {
      const value = args[++i];
      if (!value) fail(`${arg} needs a value.\n${USAGE}`);
      flags[arg.slice(2)] = value;
    } else positional.push(arg);
  }
  return { flags, positional };
}
