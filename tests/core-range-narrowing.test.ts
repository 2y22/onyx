import { afterEach, beforeEach, expect, test } from "bun:test";
import { checkCoreRangeNarrowing, registryReleases } from "../packages/compiler/src/index.ts";
import { type FixtureRegistry, onyxRelease, startFixtureRegistry } from "./fixture-registry.ts";

const name = "@acme/widget";
const original = ">=1.2.0 <2.0.0";
const raised = ">=1.6.0 <2.0.0";
let registry: FixtureRegistry;
beforeEach(() => {
  registry = startFixtureRegistry([onyxRelease(name, "1.1.0", original)]);
});
afterEach(() => registry.stop());

function gate(version: string, coreRange: string) {
  return checkCoreRangeNarrowing(
    { name, version, coreRange },
    registryReleases({ default: { url: registry.url } }),
  );
}

test("raising the Core minimum from 1.2.0 to 1.6.0 requires a major package release", async () => {
  expect(await gate("1.2.0", raised)).toMatchObject({ version: "1.1.0", coreRange: original });
  expect(await gate("2.0.0", raised)).toBeUndefined();
});

test("a patch lowering the upper bound is blocked against the previous stable release", async () => {
  registry.publish(
    onyxRelease(name, "1.1.1-rc.1", "1.2.x"),
    onyxRelease(name, "1.1.1", "1.2.x"),
    onyxRelease(name, "1.1.2", "1.2.x"),
  );
  expect(await gate("1.1.1", ">=1.2.0 <1.8.0")).toEqual({ version: "1.1.0", coreRange: original });
});

test("a minor may widen support across Core majors even when it splits the old range", async () => {
  expect(await gate("1.2.0", "1.1.x || >=1.2.0 <1.6.0 || >=1.6.0 <3.0.0")).toBeUndefined();
});

test("prerelease and initial development package versions make no stable support promise", async () => {
  registry.publish(onyxRelease(name, "0.1.0", original));
  expect(await gate("1.2.0-rc.1", raised)).toBeUndefined();
  expect(await gate("0.2.0", raised)).toBeUndefined();
});

test("only stable Core support is protected, across every major and inside alternatives", async () => {
  registry.publish(onyxRelease(name, "1.1.1", ">=1.2.0-beta.1 <3.0.0"));
  expect(await gate("1.2.0", ">=1.2.0 <3.0.0")).toBeUndefined();
  expect(await gate("1.2.0", "2.x")).toMatchObject({ version: "1.1.1" });
  expect(await gate("1.2.0", ">=1.2.0 <=2.1.0 || >=2.1.2 <3.0.0")).toMatchObject({
    version: "1.1.1",
  });
});

test("a predecessor with no valid Core Range makes no support promise", async () => {
  registry.publish(onyxRelease(name, "1.1.1", "latest"));
  expect(await gate("1.2.0", raised)).toBeUndefined();
});
