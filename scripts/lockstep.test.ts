import { afterEach, describe, expect, test } from "bun:test";
import {
  installWorkspace,
  lockstepSpec,
  type MemberSpec,
  makeTempDir,
  removeDir,
  type WorkspaceSpec,
  writeWorkspace,
} from "../tests/fixture-workspace.ts";
import { checkWorkspace } from "./lockstep.ts";

const dirs: string[] = [];
function fixture(): string {
  const dir = makeTempDir();
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) removeDir(dir);
});

const runtime = { bunVersion: "1.4.5" };

describe("checkWorkspace", () => {
  test("accepts Core, compiler and CLI at one exact version with exact internal dependencies", () => {
    const dir = fixture();
    writeWorkspace(dir, lockstepSpec("1.2.3"));
    installWorkspace(dir);

    expect(checkWorkspace(dir, runtime)).toEqual([]);
  });

  test("reports a package whose version drifts from Core's version", () => {
    const dir = fixture();
    const spec = lockstepSpec("1.2.3");
    spec.members["packages/compiler"] = { ...member(spec, "packages/compiler"), version: "1.2.4" };
    writeWorkspace(dir, spec);

    expect(checkWorkspace(dir, runtime)).toContainEqual(
      expect.objectContaining({ code: "version-drift", package: "@onyx/compiler" }),
    );
  });

  test.each([
    ["dependencies", "^1.2.3"],
    ["dependencies", "~1.2.3"],
    ["dependencies", ">=1.2.3 <2.0.0"],
    ["dependencies", "workspace:*"],
    ["dependencies", "1.2.2"],
    ["peerDependencies", "^1.2.3"],
    ["devDependencies", "workspace:^"],
  ] as const)(
    "reports an internal %s spec %p that is not the exact shared version",
    (kind, spec) => {
      const dir = fixture();
      const workspace = lockstepSpec("1.2.3");
      const cli = member(workspace, "packages/cli");
      workspace.members["packages/cli"] = {
        ...cli,
        dependencies: { "@onyx/compiler": "1.2.3" },
        [kind]: { ...(kind === "dependencies" ? cli.dependencies : {}), "@onyx/core": spec },
      };
      writeWorkspace(dir, workspace);

      expect(checkWorkspace(dir, runtime)).toContainEqual(
        expect.objectContaining({ code: "inexact-internal-dependency", package: "@onyx/cli" }),
      );
    },
  );

  test.each([
    ["dependencies", "@onyx/compiler"],
    ["devDependencies", "@onyx/cli"],
    ["peerDependencies", "@onyx/compiler"],
    ["optionalDependencies", "@onyx/cli"],
  ] as const)(
    "reports Core depending on a tool through %s (%s), even at the exact version",
    (kind, tool) => {
      const dir = fixture();
      const workspace = lockstepSpec("1.2.3");
      workspace.members["packages/core"] = {
        ...member(workspace, "packages/core"),
        [kind]: { [tool]: "1.2.3" },
      };
      writeWorkspace(dir, workspace);

      expect(checkWorkspace(dir, runtime)).toEqual([
        expect.objectContaining({ code: "core-depends-on-tool", package: "@onyx/core" }),
      ]);
    },
  );

  test("reports a workspace package outside the lockstep group, such as a capability placeholder", () => {
    const dir = fixture();
    const workspace = lockstepSpec("1.2.3");
    workspace.members["packages/http"] = { name: "@onyx/http", version: "0.0.0" };
    writeWorkspace(dir, workspace);

    expect(checkWorkspace(dir, runtime)).toEqual([
      expect.objectContaining({ code: "undeclared-workspace-package", package: "@onyx/http" }),
    ]);
  });

  test("reports a bun.lock that still records the previous shared version", () => {
    const dir = fixture();
    writeWorkspace(dir, lockstepSpec("1.2.3"));
    installWorkspace(dir);
    writeWorkspace(dir, lockstepSpec("1.3.0"));

    expect(checkWorkspace(dir, runtime)).toEqual([
      expect.objectContaining({ code: "stale-lockfile", package: "@onyx/core" }),
      expect.objectContaining({ code: "stale-lockfile", package: "@onyx/compiler" }),
      expect.objectContaining({ code: "stale-lockfile", package: "@onyx/cli" }),
    ]);
  });

  test("reports a running Bun that differs from the packageManager pin", () => {
    const dir = fixture();
    writeWorkspace(dir, { ...lockstepSpec("1.2.3"), packageManager: "bun@1.4.5" });

    expect(checkWorkspace(dir, { bunVersion: "1.4.4" })).toEqual([
      expect.objectContaining({ code: "bun-version-mismatch" }),
    ]);
  });

  test.each([[undefined], ["bun@^1.4.5"], ["npm@11.0.0"]])(
    "reports packageManager %p because Bun must be pinned exactly",
    (packageManager) => {
      const dir = fixture();
      writeWorkspace(dir, { ...lockstepSpec("1.2.3"), packageManager });

      expect(checkWorkspace(dir, runtime)).toEqual([
        expect.objectContaining({ code: "unpinned-bun" }),
      ]);
    },
  );

  test("reports a lockstep group that lacks the compiler or the CLI", () => {
    const dir = fixture();
    const workspace = lockstepSpec("1.2.3");
    delete workspace.members["packages/cli"];
    workspace.lockstep = { core: "packages/core", compiler: "packages/compiler" };
    writeWorkspace(dir, workspace);

    expect(checkWorkspace(dir, runtime)).toEqual([
      expect.objectContaining({ code: "missing-lockstep-package" }),
    ]);
  });
});

function member(spec: WorkspaceSpec, path: string): MemberSpec {
  const found = spec.members[path];
  if (!found) throw new Error(`fixture has no ${path}`);
  return found;
}
