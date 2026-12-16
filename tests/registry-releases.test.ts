import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  RegistryUnavailable,
  type Release,
  readRegistryConfig,
  registryReleases,
} from "../packages/compiler/src/index.ts";
import { type FixtureRegistry, registryEnv, startFixtureRegistry } from "./fixture-registry.ts";
import { makeTempDir, removeDir, writeJson } from "./fixture-workspace.ts";

let registry: FixtureRegistry;
let dir: string;
beforeEach(() => {
  dir = makeTempDir("onyx-registry-");
  registry = startFixtureRegistry([
    {
      name: "@acme/adapter",
      version: "2.0.0",
      peerDependencies: { "@onyx/core": ">=1.6.0 <2.0.0" },
    },
    {
      name: "@acme/adapter",
      version: "1.3.0",
      peerDependencies: { "@onyx/core": ">=1.4.0 <2.0.0" },
    },
    { name: "@acme/adapter", version: "2.1.0-rc.1", peerDependencies: { "@onyx/core": "^1.6.0" } },
    { name: "@acme/adapter", version: "1.2.0", dependencies: { "@acme/sql": "^1.0.0" } },
  ]);
});
afterEach(() => {
  registry.stop();
  removeDir(dir);
});

describe("registry release metadata", () => {
  test("lists every published release in semver order, with its declared ranges and prerelease status", async () => {
    const releases = await registryReleases({ default: { url: registry.url } }).releases(
      "@acme/adapter",
    );
    expect(
      releases.map((r: Release) => [r.version, r.prerelease, r.coreRange, r.dependencies]),
    ).toEqual([
      ["1.2.0", false, undefined, { "@acme/sql": "^1.0.0" }],
      ["1.3.0", false, ">=1.4.0 <2.0.0", {}],
      ["2.0.0", false, ">=1.6.0 <2.0.0", {}],
      ["2.1.0-rc.1", true, "^1.6.0", {}],
    ]);
  });

  test("a package the registry doesn't publish has no releases", async () => {
    expect(
      await registryReleases({ default: { url: registry.url } }).releases("@acme/none"),
    ).toEqual([]);
  });

  test("reads each package once per source", async () => {
    const source = registryReleases({ default: { url: registry.url } });
    await source.releases("@acme/adapter");
    await source.releases("@acme/adapter");
    expect(registry.requests.filter((r) => r.path === "/@acme%2fadapter")).toHaveLength(1);
  });

  test("an unreachable registry is reported as unavailable, naming it", async () => {
    const url = registry.url;
    registry.stop();
    const read = registryReleases({ default: { url } }).releases("@acme/adapter");
    await expect(read).rejects.toBeInstanceOf(RegistryUnavailable);
    await expect(read).rejects.toThrow(url);
  });

  test("a registry that answers with an error is unavailable too", async () => {
    registry.failWith(500);
    await expect(
      registryReleases({ default: { url: registry.url } }).releases("@acme/adapter"),
    ).rejects.toBeInstanceOf(RegistryUnavailable);
  });

  test("once the registry fails, later reads fail without asking it again", async () => {
    registry.failWith(500);
    const source = registryReleases({ default: { url: registry.url } });
    await expect(source.releases("@acme/adapter")).rejects.toBeInstanceOf(RegistryUnavailable);
    await expect(source.releases("@acme/other")).rejects.toBeInstanceOf(RegistryUnavailable);
    expect(registry.requests).toHaveLength(1);
  });

  test("sends a configured token as a bearer token", async () => {
    await registryReleases({ default: { url: registry.url, token: "s3cret" } }).releases(
      "@acme/adapter",
    );
    expect(registry.requests.at(-1)?.authorization).toBe("Bearer s3cret");
  });
});

describe("the configured package registry", () => {
  test("defaults to the public npm registry", () => {
    expect(readRegistryConfig(dir, {})).toEqual({
      default: { url: "https://registry.npmjs.org/" },
    });
  });

  test("reads the Application's bunfig.toml registry and scopes, expanding $VARIABLES in tokens", () => {
    writeFileSync(
      join(dir, "bunfig.toml"),
      [
        "[install]",
        'registry = "http://127.0.0.1:4873/"',
        "[install.scopes]",
        '"@acme" = { url = "http://127.0.0.1:4874/", token = "$ACME_TOKEN" }',
        '"@other" = "http://127.0.0.1:4875"',
      ].join("\n"),
    );
    expect(readRegistryConfig(dir, { ACME_TOKEN: "t0k" })).toEqual({
      default: { url: "http://127.0.0.1:4873/" },
      scopes: {
        "@acme": { url: "http://127.0.0.1:4874/", token: "t0k" },
        "@other": { url: "http://127.0.0.1:4875/" },
      },
    });
  });

  test("reads the Application's .npmrc registry and scoped registries", () => {
    writeFileSync(
      join(dir, ".npmrc"),
      "registry=http://127.0.0.1:4873\n@acme:registry=http://127.0.0.1:4874/\n",
    );
    expect(readRegistryConfig(dir, {})).toEqual({
      default: { url: "http://127.0.0.1:4873/" },
      scopes: { "@acme": { url: "http://127.0.0.1:4874/" } },
    });
  });

  test("bunfig.toml beats .npmrc, and the environment beats both, as Bun reads them", () => {
    writeFileSync(join(dir, ".npmrc"), "registry=http://127.0.0.1:1/\n");
    writeFileSync(join(dir, "bunfig.toml"), '[install]\nregistry = "http://127.0.0.1:2/"\n');
    expect(readRegistryConfig(dir, {}).default.url).toBe("http://127.0.0.1:2/");
    expect(
      readRegistryConfig(dir, { NPM_CONFIG_REGISTRY: "http://127.0.0.1:3/" }).default.url,
    ).toBe("http://127.0.0.1:3/");
    expect(
      readRegistryConfig(dir, {
        NPM_CONFIG_REGISTRY: "http://127.0.0.1:3/",
        BUN_CONFIG_REGISTRY: "http://127.0.0.1:4/",
      }).default.url,
    ).toBe("http://127.0.0.1:4/");
  });

  test("a scoped package is read from its scope's registry", async () => {
    const other = startFixtureRegistry([{ name: "@acme/adapter", version: "9.0.0" }]);
    try {
      const source = registryReleases({
        default: { url: registry.url },
        scopes: { "@acme": { url: other.url } },
      });
      expect((await source.releases("@acme/adapter")).map((r) => r.version)).toEqual(["9.0.0"]);
    } finally {
      other.stop();
    }
  });
});

describe("the fixture registry", () => {
  test("serves bun install, so fixture Applications install Core, the compiler and the CLI from it", async () => {
    const fixture = startFixtureRegistry([
      { name: "@onyx/core", version: "1.5.0" },
      { name: "@onyx/core", version: "1.6.0" },
    ]);
    try {
      writeJson(join(dir, "package.json"), {
        name: "fixture-application",
        private: true,
        dependencies: { "@onyx/core": "1.5.0" },
      });
      writeFileSync(
        join(dir, "bunfig.toml"),
        `[install]\nauto = "disable"\ncache = "${join(dir, ".cache")}"\n`,
      );
      // Asynchronous, so this process keeps serving the registry while bun installs.
      const install = Bun.spawn([process.execPath, "install", "--ignore-scripts"], {
        cwd: dir,
        env: registryEnv(fixture),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([install.stderr.text(), install.exited]);
      expect({ exitCode, stderr }).toMatchObject({ exitCode: 0 });
      const installed = await Bun.file(join(dir, "node_modules/@onyx/core/package.json")).json();
      expect(installed.version).toBe("1.5.0");
    } finally {
      fixture.stop();
    }
  }, 20_000);
});
