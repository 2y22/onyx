import { expect, test } from "bun:test";
import { join } from "node:path";
import { checkBoundaries, checkStandalone } from "../scripts/boundaries.ts";
import { checkWorkspace } from "../scripts/lockstep.ts";

const repoRoot = join(import.meta.dir, "..");

test("the repository's Core, compiler and CLI pass the lockstep check on the pinned Bun", () => {
  expect(checkWorkspace(repoRoot, { bunVersion: Bun.version })).toEqual([]);
});

test("every workspace package declares a role and stays within the package boundaries", () => {
  expect(checkBoundaries(repoRoot)).toEqual([]);
});

test("every production workspace package installs and loads with only its declared dependencies", () => {
  expect(checkStandalone(repoRoot)).toEqual([]);
}, 60_000);

test("the release workflow reaches its dry-run release only after the release matrix passes, and never publishes", async () => {
  const workflow = Bun.YAML.parse(
    await Bun.file(join(repoRoot, ".github/workflows/release.yml")).text(),
  ) as {
    jobs: Record<
      string,
      {
        needs?: string[];
        steps: { run?: string; uses?: string; with?: { name?: string; path?: string } }[];
      }
    >;
  };
  const runs = (job: string) => (workflow.jobs[job]?.steps ?? []).flatMap((s) => s.run ?? []);
  expect(runs("release-matrix").some((run) => run.includes("bun run release:matrix"))).toBe(true);
  expect(workflow.jobs.release?.needs).toContain("release-matrix");
  expect(runs("core-range").some((run) => run.includes("bun run release:narrowing"))).toBe(true);
  expect(workflow.jobs.release?.needs).toContain("core-range");
  expect(runs("public-api").some((run) => run.includes("bun run release:api"))).toBe(true);
  expect(workflow.jobs.release?.needs).toContain("public-api");
  expect(
    workflow.jobs["public-api"]?.steps.some(
      (step) =>
        step.uses?.startsWith("actions/upload-artifact@") &&
        step.with?.name === "onyx-api" &&
        step.with.path === "onyx-api",
    ),
  ).toBe(true);
  expect(
    workflow.jobs.release?.steps.some(
      (step) =>
        step.uses?.startsWith("actions/download-artifact@") && step.with?.name === "onyx-api",
    ),
  ).toBe(true);
  const everyRun = Object.keys(workflow.jobs).flatMap(runs).join("\n");
  expect(everyRun).not.toMatch(/\bpublish\b/);
});

test("the coordinated release passes the tested compiler evidence and metadata to the pack job only on success", async () => {
  const workflow = Bun.YAML.parse(
    await Bun.file(join(repoRoot, ".github/workflows/release.yml")).text(),
  ) as {
    on: { workflow_dispatch: { inputs: { trigger: { options: string[] } } } };
    jobs: Record<
      string,
      {
        steps: {
          uses?: string;
          run?: string;
          if?: string;
          with?: { path: string; name: string };
        }[];
      }
    >;
  };
  expect(workflow.on.workflow_dispatch.inputs.trigger.options).toContain("coordinated");
  const upload = workflow.jobs["release-matrix"]?.steps.find(
    (step) => step.with?.name === "coordinated-compiler",
  );
  expect(upload?.if).toContain("success() && inputs.trigger == 'coordinated'");
  expect(upload?.with?.path.trim().split("\n")).toEqual([
    "packages/compiler/onyx-evidence.json",
    "packages/compiler/package.json",
  ]);
  const steps = workflow.jobs.release?.steps ?? [];
  const download = steps.findIndex(
    (step) =>
      step.uses?.startsWith("actions/download-artifact@") &&
      step.with?.name === "coordinated-compiler" &&
      step.with.path === "packages/compiler",
  );
  expect(download).toBeGreaterThanOrEqual(0);
  expect(download).toBeLessThan(steps.findIndex((step) => step.run?.includes("bun pm pack")));
});

test("the release workflow checks migration guidance before uploading the staged manifests", async () => {
  const workflow = Bun.YAML.parse(
    await Bun.file(join(repoRoot, ".github/workflows/release.yml")).text(),
  ) as { jobs: Record<string, { steps: { run?: string; with?: { name: string } }[] }> };
  const steps = workflow.jobs["public-api"]?.steps ?? [];
  const check = steps.findIndex((s) => s.run?.includes("bun scripts/release-notes.ts onyx-api"));
  expect(check).toBeGreaterThan(steps.findIndex((s) => s.run?.includes("release:api")));
  expect(check).toBeLessThan(steps.findIndex((s) => s.with?.name === "onyx-api"));
});
