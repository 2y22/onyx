import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Diagnostic } from "@onyx/core";
import semver from "semver";
import { runChecks } from "./check.ts";
import { isBounded } from "./core-ranges.ts";
import {
  type EcosystemSnapshot,
  type EvidenceRecord,
  type EvidenceSource,
  isSnapshot,
} from "./evidence.ts";
import { readPackageTree } from "./installed-tree.ts";
import { dependencyDiagnostics } from "./onyx-dependencies.ts";
import { CORE, satisfiesWithConsent } from "./onyx-packages.ts";
import type { ReleaseSource } from "./registry.ts";

const COMPILER = "@onyx/compiler";
const CLI = "@onyx/cli";
export interface Combination {
  core: string;
  compiler: string;
  cli: string;
  roles: string[];
  mandatory: boolean;
}
export async function selectCombinations(
  coreRange: string,
  releases: ReleaseSource,
): Promise<Combination[]> {
  const versions = (await releases.releases(CORE)).map((r) => r.version);
  const stable = versions.filter((v) => satisfiesWithConsent(v, coreRange, false));
  const roles = new Map<string, string[]>();
  const add = (version: string, role: string) => {
    roles.set(version, [...(roles.get(version) ?? []), role]);
  };

  const [minimum] = stable;
  if (minimum) add(minimum, "minimum");
  const latestOfMajor = new Map(stable.map((v) => [semver.major(v), v]));
  for (const [major, version] of latestOfMajor) add(version, `latest stable ${major}.x`);
  for (const candidate of currentCandidates(versions)) {
    if (satisfiesWithConsent(candidate, coreRange, true)) add(candidate, "candidate");
  }

  return [...roles]
    .sort(([a], [b]) => semver.compare(a, b))
    .map(([core, why]) => ({
      core,
      compiler: core,
      cli: core,
      roles: why,
      mandatory: why.some((role) => role !== "candidate"),
    }));
}
function currentCandidates(versions: readonly string[]): string[] {
  const published = new Set(versions);
  const newest = new Map<string, string>();
  for (const version of versions) {
    if (!semver.prerelease(version)) continue;
    const line = `${semver.major(version)}.${semver.minor(version)}.${semver.patch(version)}`;
    if (!published.has(line)) newest.set(line, version);
  }
  return [...newest.values()];
}
export interface MatrixOptions {
  releases: ReleaseSource;
  env: Readonly<Record<string, string | undefined>>;
  run: string;
  source: EvidenceSource;
  candidates?: boolean;
}

export interface CombinationResult extends Combination {
  status: "passed" | "failed" | "not-run";
  reason?: string;
  diagnostics?: Diagnostic[];
}

export interface MatrixResult {
  package: string;
  version: string;
  bun: string;
  combinations: CombinationResult[];
  records: EvidenceRecord[];
  blocked: string[];
}

export async function testRelease(dir: string, options: MatrixOptions): Promise<MatrixResult> {
  const manifest = readManifest(dir);
  const range = peerCoreRange(manifest);
  const subject = `${manifest.name} ${manifest.version}`;
  if (range === undefined || !isBounded(range))
    return untestable(
      manifest,
      `${subject} declares no bounded Core Range (${range ?? "none"}), so it can't be tested`,
    );
  const combinations = (await selectCombinations(range, options.releases)).filter(
    (c) => options.candidates !== false || c.mandatory,
  );
  if (!combinations.some((c) => c.mandatory))
    return untestable(
      manifest,
      `no published stable Core satisfies ${subject}'s Core Range ${range}`,
    );
  return runCombinations(dir, manifest, combinations, options);
}

function untestable(manifest: Manifest, reason: string): MatrixResult {
  return {
    package: manifest.name,
    version: manifest.version,
    bun: Bun.version,
    combinations: [],
    records: [],
    blocked: [reason],
  };
}

export interface CandidateResult {
  core: string;
  packages: MatrixResult[];
  records: EvidenceRecord[];
  blocked: string[];
}
export async function testCoreCandidate(
  core: string,
  dirs: readonly string[],
  options: MatrixOptions,
): Promise<CandidateResult> {
  const candidate: Combination = {
    core,
    compiler: core,
    cli: core,
    roles: ["candidate"],
    mandatory: true,
  };
  const packages = await Promise.all(
    dirs.map((dir) => {
      const manifest = readManifest(dir);
      const range = peerCoreRange(manifest);
      const inRange = range !== undefined && satisfiesWithConsent(core, range, true);
      return runCombinations(dir, manifest, inRange ? [candidate] : [], options);
    }),
  );
  return {
    core,
    packages,
    records: packages.flatMap((p) => p.records),
    blocked: packages.flatMap((p) => p.blocked),
  };
}

async function runCombinations(
  dir: string,
  manifest: Manifest,
  combinations: Combination[],
  options: MatrixOptions,
): Promise<MatrixResult> {
  const results = await Promise.all(
    combinations.map((combination) => runCombination(dir, manifest, combination, options)),
  );
  const describe = (c: CombinationResult) =>
    `${manifest.name} ${manifest.version} ${c.status === "failed" ? "failed against" : "was not tested against"} Core ${c.core}, compiler ${c.compiler}, CLI ${c.cli} on Bun ${Bun.version} (${c.roles.join(", ")})${c.reason ? `: ${c.reason}` : ""}`;
  return {
    package: manifest.name,
    version: manifest.version,
    bun: Bun.version,
    combinations: results.map(({ result }) => result),
    records: results.flatMap(({ record }) => (record ? [record] : [])),
    blocked: results
      .map(({ result }) => result)
      .filter((c) => c.mandatory && c.status !== "passed")
      .map(describe),
  };
}

async function runCombination(
  dir: string,
  manifest: Manifest,
  combination: Combination,
  options: MatrixOptions,
): Promise<{ result: CombinationResult; record?: EvidenceRecord }> {
  const notRun = (reason: string) => ({
    result: { ...combination, status: "not-run" as const, reason },
  });
  for (const [name, version] of Object.entries(toolPins(combination))) {
    const published = (await options.releases.releases(name)).some((r) => r.version === version);
    if (!published) return notRun(`${name} ${version} is not published`);
  }
  if (typeof manifest.scripts?.test !== "string")
    return notRun(`${manifest.name} has no test script`);

  const work = realpathSync(mkdtempSync(join(tmpdir(), "onyx-matrix-")));
  try {
    cpSync(dir, work, {
      recursive: true,
      filter: (source) => !/[\\/](node_modules|bun\.lockb?)$/.test(source),
    });
    writeFileSync(
      join(work, "package.json"),
      `${JSON.stringify(pinned(manifest, combination), null, 2)}\n`,
    );
    const install = await spawn([process.execPath, "install"], work, options.env);
    const tree = readPackageTree(work);
    const diagnostics = dependencyDiagnostics(tree, tree.root, dir);
    if (diagnostics.length)
      return {
        result: { ...notRun(diagnostics.map((d) => d.title).join(", ")).result, diagnostics },
      };
    if (install.exitCode !== 0) return notRun(`bun install failed: ${install.output.trim()}`);
    const test = await spawn([process.execPath, "run", "test"], work, options.env);
    const outcome = test.exitCode === 0 ? "passed" : "failed";
    const dependencies = installedOnyxDependencies(work, manifest);
    return {
      result: { ...combination, status: outcome },
      record: {
        package: manifest.name,
        version: manifest.version,
        core: combination.core,
        compiler: combination.compiler,
        cli: combination.cli,
        bun: Bun.version,
        ...(Object.keys(dependencies).length > 0 ? { dependencies } : {}),
        outcome,
        source: options.source,
        run: options.run,
      },
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const toolPins = (c: Combination): Record<string, string> => ({
  [CORE]: c.core,
  [COMPILER]: c.compiler,
  [CLI]: c.cli,
});

function pinned(manifest: Manifest, combination: Combination): Manifest {
  const pins = toolPins(combination);
  return {
    ...manifest,
    devDependencies: { ...manifest.devDependencies, ...pins },
    overrides: { ...manifest.overrides, ...pins },
  };
}
function installedOnyxDependencies(work: string, manifest: Manifest): Record<string, string> {
  const declared = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ]);
  const installed: Record<string, string> = {};
  for (const name of declared) {
    if (name === CORE || name === COMPILER || name === CLI) continue;
    let dependency: Manifest;
    try {
      dependency = readManifest(join(work, "node_modules", name));
    } catch {
      continue;
    }
    const declaresCore = [
      dependency.dependencies,
      dependency.optionalDependencies,
      dependency.peerDependencies,
    ].some((field) => field && CORE in field);
    if (declaresCore) installed[name] = dependency.version;
  }
  return installed;
}

interface Manifest {
  name: string;
  version: string;
  scripts?: Record<string, unknown>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
  [field: string]: unknown;
}

function readManifest(dir: string): Manifest {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Manifest;
}

function peerCoreRange(manifest: Manifest): string | undefined {
  return manifest.peerDependencies?.[CORE];
}

async function spawn(
  cmd: string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<{ exitCode: number; output: string }> {
  const proc = Bun.spawn(cmd, { cwd, env: { ...env }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    proc.stdout.text(),
    proc.stderr.text(),
    proc.exited,
  ]);
  return { exitCode, output: `${stdout}${stderr}` };
}

export async function testCoordinatedRelease(
  root: string,
  version: string,
  dirs: readonly string[],
  options: Pick<MatrixOptions, "run" | "env">,
): Promise<EcosystemSnapshot> {
  const tool = (name: string) => {
    const manifest = readManifest(join(root, "packages", name));
    if (manifest.name !== `@onyx/${name}` || manifest.version !== version)
      throw new Error(`Expected @onyx/${name} ${version}`);
    return manifest.version;
  };
  const snapshot = {
    core: tool("core"),
    compiler: tool("compiler"),
    cli: tool("cli"),
    bun: Bun.version,
    run: options.run,
    packages: Object.fromEntries(
      dirs.map((dir) => {
        const { name, version } = readManifest(dir);
        return [name, version];
      }),
    ),
  };
  if (!isSnapshot(snapshot) || Object.keys(snapshot.packages).length !== dirs.length)
    throw new Error("An Ecosystem Snapshot requires unique packages and exact versions");
  const app = mkdtempSync(join(tmpdir(), "onyx-coordinated-"));
  try {
    const imports: string[] = [];
    for (const dir of [
      join(root, "packages/core"),
      join(root, "packages/compiler"),
      join(root, "packages/cli"),
      ...dirs,
    ]) {
      const { name } = readManifest(dir);
      if (!/^(?:@[a-z0-9_-][a-z0-9._-]*\/)?[a-z0-9_-][a-z0-9._-]*$/i.test(name))
        throw new Error(`Invalid package name ${name}`);
      const link = join(app, "node_modules", name);
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(dir, link, "dir");
      if (name !== CLI) imports.push(`import ${JSON.stringify(name)};`);
    }
    writeFileSync(
      join(app, "package.json"),
      JSON.stringify({
        name: "onyx-coordinated-release",
        dependencies: { [CORE]: version, ...snapshot.packages },
        devDependencies: { [COMPILER]: version, [CLI]: version },
        onyx: { prereleases: [CORE, ...Object.keys(snapshot.packages)] },
      }),
    );
    const errors = runChecks(app, {
      cli: { version, manifestPath: join(root, "packages/cli/package.json") },
    }).filter((d) => d.severity === "error");
    if (errors.length)
      throw new Error(errors.map((d) => `${d.code} ${d.title}: ${d.cause}`).join("\n"));
    const load = await spawn(
      [process.execPath, "--no-install", "-e", imports.join("\n")],
      app,
      options.env,
    );
    if (load.exitCode !== 0) throw new Error(load.output);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
  const suite = await spawn([process.execPath, "test"], root, options.env);
  if (suite.exitCode !== 0) throw new Error(`Integration tests failed\n${suite.output}`);
  return snapshot;
}
