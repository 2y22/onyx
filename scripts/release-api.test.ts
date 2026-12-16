import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type FixtureRegistry,
  registryEnv,
  startFixtureRegistry,
} from "../tests/fixture-registry.ts";
import { makeTempDir, removeDir, writeJson } from "../tests/fixture-workspace.ts";

let registry: FixtureRegistry;
let work: string;
beforeEach(() => {
  registry = startFixtureRegistry();
  work = makeTempDir("onyx-api-");
});
afterEach(() => {
  registry.stop();
  removeDir(work);
});

async function release(
  version: string,
  source: string,
  entries: Record<string, string> = { ".": "./index.ts" },
) {
  writeJson(join(work, "package.json"), {
    name: "@acme/widget",
    version,
    exports: entries,
    onyx: { role: "capability" },
  });
  writeFileSync(join(work, "index.ts"), source);
  const proc = Bun.spawn(
    [process.execPath, join(import.meta.dir, "release-api.ts"), "package", work],
    {
      cwd: work,
      env: registryEnv(registry),
      stderr: "pipe",
      stdout: "pipe",
    },
  );
  const [exitCode, stderr] = await Promise.all([proc.exited, proc.stderr.text()]);
  return { exitCode, stderr };
}

async function publish(version: string, source: string) {
  expect(await release(version, source)).toEqual({ exitCode: 0, stderr: "" });
  const manifest = JSON.parse(readFileSync(join(work, "onyx-api", "package.json"), "utf8"));
  registry.publish(manifest);
  return manifest;
}

const original = "export function connect(url: string) { return url.length }";

test("a minor that removes an export names the missing item", async () => {
  await publish("1.0.0", original);
  const result = await release("1.1.0", "export {}");
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("removed connect");
});

test.each(["1.1.0", "1.0.1"])("%s blocks incompatible signatures by name", async (version) => {
  await publish("1.0.0", original);
  const result = await release(version, "export function connect(url: number) { return url }");
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("incompatible connect");
});

test("a minor blocks an incompatible exported type", async () => {
  await publish("1.0.0", "export interface Options {url:string}");
  const result = await release("1.1.0", "export interface Options {url:number}");
  expect(result.stderr).toContain("incompatible Options");
});

const deprecated = `/** @deprecated Use open instead. */\n${original}`;
test("a minor may add exports and deprecate an existing export", async () => {
  await publish("1.0.0", original);
  const manifest = await publish("1.1.0", `${deprecated}\nexport const open = connect;`);
  expect(manifest.onyx.api.deprecated).toEqual([". connect"]);
});

test("a major permits removal after deprecation anywhere in the previous stable major", async () => {
  await publish("1.0.0", deprecated);
  await publish("1.1.0", original);
  expect(await release("2.0.0", "export {}")).toEqual({ exitCode: 0, stderr: "" });
});

test("a major blocks removal without a stable deprecation in the previous major", async () => {
  await publish("1.0.0", original);
  await publish("1.1.0-rc.1", deprecated);
  const result = await release("2.0.0", "export {}");
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("without prior deprecation");
  expect(result.stderr).toContain("connect");
});

test("the staged release manifest carries entry points and declarations into the tarball", async () => {
  writeFileSync(join(work, "client.ts"), 'export { connect as open } from "./index.ts";');
  expect(
    await release("1.0.0", original, { ".": "./index.ts", "./client": "./client.ts" }),
  ).toEqual({ exitCode: 0, stderr: "" });
  const staged = join(work, "onyx-api", "package.json");
  const manifest = JSON.parse(readFileSync(staged, "utf8"));
  expect(manifest.onyx.api.entries["./client"]).toBe("./client.d.ts");
  expect(manifest.onyx.api.declarations["index.d.ts"]).toContain("connect(url: string): number");
  registry.publish(manifest);
  writeFileSync(join(work, "package.json"), readFileSync(staged));
  const pack = Bun.spawnSync([process.execPath, "pm", "pack", "--filename", "widget.tgz"], {
    cwd: work,
  });
  expect(pack.success).toBe(true);
  const archive = new Bun.Archive(await Bun.file(join(work, "widget.tgz")).bytes());
  const packed = (await archive.files()).get("package/package.json");
  expect((await packed?.json())?.onyx.api).toEqual(manifest.onyx.api);
  const result = await release("1.0.1", original);
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("./client");
});

test("a minor cannot remove an optional public member through a re-export", async () => {
  writeFileSync(join(work, "client.ts"), "export interface Client { close?(): void }");
  const source = 'export type { Client } from "./client.ts";';
  await publish("1.0.0", source);
  writeFileSync(join(work, "client.ts"), "export interface Client {}");
  const result = await release("1.1.0", source);
  expect(result.stderr).toContain("removed Client.close");
});

test("a Core candidate stages all three lockstep manifests for the release job", async () => {
  const root = join(import.meta.dir, "..");
  const proc = Bun.spawn(
    [process.execPath, join(import.meta.dir, "release-api.ts"), "core-candidate", "1.0.0-rc.1"],
    { cwd: work, env: registryEnv(registry), stderr: "pipe" },
  );
  expect(await proc.stderr.text()).toBe("");
  expect(await proc.exited).toBe(0);
  for (const dir of ["core", "compiler", "cli"]) {
    const staged = await Bun.file(join(work, "onyx-api", "packages", dir, "package.json")).json();
    expect(staged.onyx.api.entries["./package.json"]).toBe("./package.json");
    expect(staged.version).toBe(
      (await Bun.file(join(root, "packages", dir, "package.json")).json()).version,
    );
  }
}, 30000);

test("a minor may widen a parameter and add an optional member while retaining generic exports", async () => {
  const stable =
    "export interface Result<T> {value:T}\nexport class Client { private url = 'a' }\n";
  await publish("1.0.0", stable + original);
  const result = await release(
    "1.1.0",
    stable.replace("value:T", "value:T; label?:string") +
      original.replace("url: string", "url: string | string[]"),
  );
  expect(result).toEqual({ exitCode: 0, stderr: "" });
});

test("a prerelease records its API without becoming a stable baseline", async () => {
  await publish("1.0.0", original);
  await publish("1.1.0-rc.1", "export {}");
  expect((await release("1.1.0", "export {}")).stderr).toContain("removed connect");
});

test("a minor cannot turn a runtime export into a type-only re-export", async () => {
  writeFileSync(join(work, "model.ts"), "export class Client {}");
  await publish("1.0.0", 'export { Client } from "./model.ts";');
  const result = await release("1.1.0", 'export type { Client } from "./model.ts";');
  expect(result.stderr).toContain("Client");
});

test("coordinated API recording preserves the compiler's Ecosystem Snapshot", async () => {
  const snapshot = { core: "1.0.0", packages: [] };
  writeJson(join(work, "package.json"), { onyx: { lockstep: { compiler: "packages/compiler" } } });
  const dir = join(work, "packages/compiler");
  mkdirSync(dir, { recursive: true });
  writeJson(join(dir, "package.json"), {
    name: "@onyx/compiler",
    version: "1.0.0",
    onyx: { snapshot },
    exports: "./index.ts",
  });
  writeFileSync(join(dir, "index.ts"), original);
  const proc = Bun.spawn(
    [process.execPath, join(import.meta.dir, "release-api.ts"), "coordinated", "1.0.0"],
    { cwd: work, env: registryEnv(registry), stderr: "pipe" },
  );
  expect(await proc.stderr.text()).toBe("");
  expect(await proc.exited).toBe(0);
  const staged = await Bun.file(join(work, "onyx-api/packages/compiler/package.json")).json();
  expect(staged.onyx.snapshot).toEqual(snapshot);
  expect(staged.onyx.api.entries["."]).toBe("./index.d.ts");
});

test("a major cannot drop an undeprecated static method", async () => {
  await publish("1.0.0", "export class Client { static open() {} }");
  expect((await release("2.0.0", "export class Client {}")).stderr).toContain(
    "removed Client.open",
  );
});

test("a patch cannot make a writable member readonly", async () => {
  await publish("1.0.0", "export interface Options {url:string}");
  expect(
    (await release("1.0.1", "export interface Options {readonly url:string}")).stderr,
  ).toContain("incompatible Options.url");
});

test("0.x releases are not treated as stable and require no deprecation before 1.0.0", async () => {
  await publish("0.1.0", original);
  await publish("0.2.0", "export const open = 1;");
  expect(await release("1.0.0", "export {}")).toEqual({ exitCode: 0, stderr: "" });
});

test("a JSON entry point cannot be removed in a minor but may be removed in a major", async () => {
  writeJson(join(work, "meta.json"), { ok: true });
  expect(
    await release("1.0.0", original, { ".": "./index.ts", "./meta.json": "./meta.json" }),
  ).toEqual({ exitCode: 0, stderr: "" });
  registry.publish(JSON.parse(readFileSync(join(work, "onyx-api", "package.json"), "utf8")));
  const minor = await release("1.1.0", original, { ".": "./index.ts" });
  expect(minor.exitCode).toBe(1);
  expect(minor.stderr).toContain("./meta.json");
  expect(await release("2.0.0", original, { ".": "./index.ts" })).toEqual({
    exitCode: 0,
    stderr: "",
  });
});
