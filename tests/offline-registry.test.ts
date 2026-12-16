import { afterEach, beforeEach, expect, test } from "bun:test";
import { readRegistryConfig } from "../packages/compiler/src/index.ts";
import { makeTempDir, removeDir, writeJson } from "./fixture-workspace.ts";

// tests/offline.ts, preloaded by bunfig.toml, keeps every test off the public registry.
let dir: string;
beforeEach(() => {
  dir = makeTempDir("onyx-offline-");
  writeJson(`${dir}/package.json`, { name: "fixture-application", private: true });
});
afterEach(() => removeDir(dir));

test("an Application with no registry configured resolves to a closed loopback port in tests", () => {
  expect(readRegistryConfig(dir).default.url).toBe("http://127.0.0.1:9/");
});

test("spawned bun and onyx processes inherit the closed registry", () => {
  const view = Bun.spawnSync([process.execPath, "pm", "view", "@onyx/core", "version"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(view.success).toBe(false);
  expect(view.stderr.toString()).toContain("ConnectionRefused");
});

test("fetch refuses any host but loopback", async () => {
  await expect(fetch("https://registry.npmjs.org/@onyx%2fcore")).rejects.toThrow(
    "Tests must not contact registry.npmjs.org",
  );
});
