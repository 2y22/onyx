import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { checkWithChoices, registryReleases, runChecks } from "../packages/compiler/src/index.ts";
import type { Diagnostic, UpgradeChoices } from "../packages/core/src/index.ts";
import { writeApplication } from "./fixture-application.ts";
import {
  type FixtureRegistry,
  type FixtureRelease,
  onyxRelease,
  startFixtureRegistry,
  toolchainReleases,
} from "./fixture-registry.ts";
import {
  contradiction,
  type OnyxApplicationSpec,
  onyxPackage,
  writeOnyxApplication,
} from "./fixture-tree.ts";
import { makeTempDir, removeDir } from "./fixture-workspace.ts";

let app: string;
let registry: FixtureRegistry;
beforeEach(() => {
  app = makeTempDir("onyx-choices-");
  registry = startFixtureRegistry();
});
afterEach(() => {
  registry.stop();
  removeDir(app);
});

const cli = (version: string) => ({
  version,
  manifestPath: join(app, "node_modules", "@onyx", "cli", "package.json"),
});

/** `onyx check` with upgrade choices, reading releases from the fixture registry. */
async function check(spec: OnyxApplicationSpec, releases: FixtureRelease[]) {
  writeOnyxApplication(app, spec);
  registry.publish(...releases);
  return (
    await checkWithChoices(app, {
      cli: cli(spec.core),
      releases: registryReleases({ default: { url: registry.url } }),
    })
  ).diagnostics;
}

const choicesOf = (diagnostics: Diagnostic[], code: string) =>
  diagnostics.find((d) => d.code === code)?.choices;

/** The published side of the transitive conflict: A → X and B → Y, each with a newer release. */
const transitiveReleases: FixtureRelease[] = [
  ...toolchainReleases("1.5.0", "1.6.0", "2.0.0", "2.1.0", "2.2.0-rc.1"),
  { name: "@acme/a", version: "1.0.0", dependencies: { "@acme/x": "1.0.0" } },
  { name: "@acme/a", version: "2.0.0", dependencies: { "@acme/x": "^2.0.0" } },
  onyxRelease("@acme/x", "1.0.0", ">=1.4.0 <2.0.0"),
  onyxRelease("@acme/x", "2.0.0", ">=2.0.0 <3.0.0"),
  { name: "@acme/b", version: "1.0.0", dependencies: { "@acme/y": "^1.0.0" } },
  { name: "@acme/b", version: "1.1.0", dependencies: { "@acme/y": "^1.1.0" } },
  onyxRelease("@acme/y", "1.0.0", ">=2.0.0 <3.0.0"),
  onyxRelease("@acme/y", "1.1.0", ">=1.4.0 <3.0.0"),
];

describe("upgrade choices", () => {
  test("a transitive Core range conflict offers a release of B that supports Core 1, or a release of A that supports Core 2 with Core, compiler and CLI upgraded together", async () => {
    const diagnostics = await check(contradiction("1.5.0"), transitiveReleases);
    expect(choicesOf(diagnostics, "ONYX2012")).toEqual({
      status: "computed",
      choices: [
        {
          kind: "individual",
          older: false,
          title: "Update @acme/b to 1.1.0, which works with the installed Core 1.5.0",
          changes: [{ package: "@acme/b", from: "1.0.0", to: "1.1.0" }],
        },
        {
          kind: "coordinated",
          older: false,
          title:
            "Update @acme/a to 2.0.0 and upgrade Core, the compiler and the CLI together to 2.1.0",
          changes: [
            { package: "@acme/a", from: "1.0.0", to: "2.0.0" },
            { package: "@onyx/core", from: "1.5.0", to: "2.1.0" },
            { package: "@onyx/compiler", from: "1.5.0", to: "2.1.0" },
            { package: "@onyx/cli", from: "1.5.0", to: "2.1.0" },
          ],
        },
      ],
    });
  });

  test("choices never change a verdict: without them the diagnostics are exactly onyx check's", async () => {
    const diagnostics = await check(contradiction("1.5.0"), transitiveReleases);
    expect(diagnostics.map(({ choices, ...rest }) => rest)).toEqual(
      runChecks(app, { cli: cli("1.5.0") }),
    );
  });
  test("Core 1.5.0 with an adapter whose new major requires Core 1.6 offers the compatible adapter release, labelled older, or Core, compiler and CLI upgraded together", async () => {
    const diagnostics = await check(
      {
        core: "1.5.0",
        dependencies: { "@acme/adapter": "2.0.0" },
        installed: {
          "node_modules/@acme/adapter": onyxPackage("@acme/adapter", ">=1.6.0 <2.0.0", {
            version: "2.0.0",
          }),
        },
      },
      [
        ...toolchainReleases("1.4.0", "1.5.0", "1.6.0", "2.0.0"),
        onyxRelease("@acme/adapter", "1.2.0", ">=1.2.0 <2.0.0"),
        onyxRelease("@acme/adapter", "1.3.0", ">=1.4.0 <2.0.0"),
        onyxRelease("@acme/adapter", "2.0.0", ">=1.6.0 <2.0.0"),
      ],
    );
    expect(choicesOf(diagnostics, "ONYX2011")).toEqual({
      status: "computed",
      choices: [
        {
          kind: "coordinated",
          older: false,
          title: "Upgrade Core, the compiler and the CLI together to 1.6.0",
          changes: [
            { package: "@onyx/core", from: "1.5.0", to: "1.6.0" },
            { package: "@onyx/compiler", from: "1.5.0", to: "1.6.0" },
            { package: "@onyx/cli", from: "1.5.0", to: "1.6.0" },
          ],
        },
        {
          kind: "individual",
          older: true,
          title:
            "Use the older release @acme/adapter 1.3.0, which works with the installed Core 1.5.0",
          changes: [{ package: "@acme/adapter", from: "2.0.0", to: "1.3.0" }],
        },
      ],
    });
  });
  test("when no published release resolves the conflict, it names each dependency to replace or remove", async () => {
    const diagnostics = await check(contradiction("1.5.0"), [
      ...toolchainReleases("1.5.0", "2.0.0"),
      { name: "@acme/a", version: "1.0.0", dependencies: { "@acme/x": "1.0.0" } },
      { name: "@acme/b", version: "1.0.0", dependencies: { "@acme/y": "1.0.0" } },
      onyxRelease("@acme/x", "1.0.0", ">=1.4.0 <2.0.0"),
      onyxRelease("@acme/y", "1.0.0", ">=2.0.0 <3.0.0"),
    ]);
    expect(choicesOf(diagnostics, "ONYX2012")).toEqual({
      status: "computed",
      choices: [
        {
          kind: "replace",
          older: false,
          title:
            "Replace or remove @acme/a: no published release of it works with a Core that every other package supports",
          changes: [{ package: "@acme/a", from: "1.0.0" }],
        },
        {
          kind: "replace",
          older: false,
          title:
            "Replace or remove @acme/b: no published release of it works with a Core that every other package supports",
          changes: [{ package: "@acme/b", from: "1.0.0" }],
        },
      ],
    });
  });

  describe("prereleases and Core", () => {
    const adapterNeedsCore2: OnyxApplicationSpec = {
      core: "1.5.0",
      dependencies: { "@acme/adapter": "1.0.0" },
      installed: {
        "node_modules/@acme/adapter": onyxPackage("@acme/adapter", ">=2.1.0-rc.0 <3.0.0"),
      },
    };
    const releases = [
      ...toolchainReleases("1.5.0", "2.1.0-rc.1"),
      onyxRelease("@acme/adapter", "1.0.0", ">=2.1.0-rc.0 <3.0.0"),
      onyxRelease("@acme/adapter", "1.1.0-beta.1", ">=1.4.0 <2.0.0"),
    ];

    test("without consent no prerelease is offered, so the dependency must be replaced", async () => {
      const diagnostics = await check(adapterNeedsCore2, releases);
      expect(choicesOf(diagnostics, "ONYX2011")).toEqual({
        status: "computed",
        choices: [
          {
            kind: "replace",
            older: false,
            title:
              "Replace or remove @acme/adapter: no published release of it works with a Core that every other package supports",
            changes: [{ package: "@acme/adapter", from: "1.0.0" }],
          },
        ],
      });
    });

    test("consent to Core prereleases offers the Core release candidate, and nothing else's prerelease", async () => {
      const diagnostics = await check(
        {
          ...adapterNeedsCore2,
          onyx: { prereleases: ["@onyx/core", "@onyx/compiler", "@onyx/cli"] },
        },
        releases,
      );
      const choices = choicesOf(diagnostics, "ONYX2011");
      expect(choices).toEqual({
        status: "computed",
        choices: [
          {
            kind: "coordinated",
            older: false,
            title: "Upgrade Core, the compiler and the CLI together to 2.1.0-rc.1",
            changes: [
              { package: "@onyx/core", from: "1.5.0", to: "2.1.0-rc.1" },
              { package: "@onyx/compiler", from: "1.5.0", to: "2.1.0-rc.1" },
              { package: "@onyx/cli", from: "1.5.0", to: "2.1.0-rc.1" },
            ],
          },
        ],
      });
    });

    test("no choice ever adds a second Core: each moves the one Core, at most once", async () => {
      const diagnostics = await check(contradiction("1.5.0"), transitiveReleases);
      const changes = diagnostics.flatMap((d) =>
        d.choices?.status === "computed" ? d.choices.choices.map((c) => c.changes) : [],
      );
      expect(changes.length).toBeGreaterThan(0);
      for (const change of changes) {
        const cores = change.filter((c) => c.package === "@onyx/core");
        expect(cores.length).toBeLessThanOrEqual(1);
        expect(cores.every((c) => c.from === "1.5.0" && c.to !== undefined)).toBe(true);
      }
    });
  });

  test("with the registry unreachable, verdicts are unchanged and each diagnostic says its choices are unavailable", async () => {
    const url = registry.url;
    registry.stop();
    writeOnyxApplication(app, contradiction("1.5.0"));
    const { diagnostics } = await checkWithChoices(app, {
      cli: cli("1.5.0"),
      releases: registryReleases({ default: { url } }),
    });
    expect(diagnostics.map(({ choices, ...rest }) => rest)).toEqual(
      runChecks(app, { cli: cli("1.5.0") }),
    );
    expect(choicesOf(diagnostics, "ONYX2012")).toEqual({
      status: "unavailable",
      reason: expect.stringContaining(
        `Upgrade choices couldn't be computed. The package registry at ${url} could not be read`,
      ),
    });
  });
  test("a duplicate Core offers the release that stops nesting a second copy, or the one Core every package accepts", async () => {
    const diagnostics = await check(
      {
        core: "1.5.0",
        dependencies: { "@acme/legacy": "1.0.0" },
        installed: {
          "node_modules/@acme/legacy": onyxPackage("@acme/legacy", ">=1.4.0 <2.0.0", {
            dependencies: { "@onyx/core": "1.4.0" },
          }),
          "node_modules/@acme/legacy/node_modules/@onyx/core": {
            name: "@onyx/core",
            version: "1.4.0",
          },
        },
      },
      [
        ...toolchainReleases("1.4.0", "1.5.0"),
        onyxRelease("@acme/legacy", "1.0.0", ">=1.4.0 <2.0.0", {
          dependencies: { "@onyx/core": "1.4.0" },
        }),
        onyxRelease("@acme/legacy", "1.1.0", ">=1.4.0 <2.0.0"),
      ],
    );
    expect(diagnostics.map((d) => d.code)).toEqual(["ONYX2008"]);
    expect(choicesOf(diagnostics, "ONYX2008")).toEqual({
      status: "computed",
      choices: [
        {
          kind: "individual",
          older: false,
          title: "Update @acme/legacy to 1.1.0, which works with the installed Core 1.5.0",
          changes: [{ package: "@acme/legacy", from: "1.0.0", to: "1.1.0" }],
        },
        {
          kind: "coordinated",
          older: true,
          title: "Move Core, the compiler and the CLI together back to the older 1.4.0",
          changes: [
            { package: "@onyx/core", from: "1.5.0", to: "1.4.0" },
            { package: "@onyx/compiler", from: "1.5.0", to: "1.4.0" },
            { package: "@onyx/cli", from: "1.5.0", to: "1.4.0" },
          ],
        },
      ],
    });
  });
  describe("toolchain", () => {
    const releases = [
      ...toolchainReleases("1.4.0", "1.5.0", "1.6.0", "1.8.0-rc.1"),
      { name: "@onyx/core", version: "1.7.0" },
    ];
    const lockstep = (to: string, from: Record<string, string>) =>
      ["@onyx/core", "@onyx/compiler", "@onyx/cli"].flatMap((name) =>
        from[name] === to ? [] : [{ package: name, from: from[name], to }],
      );

    test("pins that disagree offer each version published for all three tools, newest first and the older one labelled", async () => {
      writeApplication(app, {
        pins: { core: "1.5.0", compiler: "1.4.0", cli: "1.5.0" },
        installed: { core: "1.5.0", compiler: "1.4.0", cli: "1.5.0" },
      });
      registry.publish(...releases);
      const { diagnostics } = await checkWithChoices(app, {
        cli: cli("1.5.0"),
        releases: registryReleases({ default: { url: registry.url } }),
      });
      const current = { "@onyx/core": "1.5.0", "@onyx/compiler": "1.4.0", "@onyx/cli": "1.5.0" };
      const choices: UpgradeChoices = {
        status: "computed",
        choices: [
          {
            kind: "coordinated",
            older: false,
            title: "Pin Core, the compiler and the CLI exactly to 1.6.0, then run bun install",
            changes: lockstep("1.6.0", current),
          },
          {
            kind: "coordinated",
            older: false,
            title: "Pin Core, the compiler and the CLI exactly to 1.5.0, then run bun install",
            changes: lockstep("1.5.0", current),
          },
          {
            kind: "coordinated",
            older: true,
            title: "Pin Core, the compiler and the CLI exactly to 1.4.0, then run bun install",
            changes: lockstep("1.4.0", current),
          },
        ],
      };
      expect(diagnostics.map((d) => [d.code, d.choices])).toEqual([
        ["ONYX2002", choices],
        ["ONYX2003", choices],
      ]);
    });

    test("a stale install offers the pinned release, from what is installed", async () => {
      writeApplication(app, {
        pins: { core: "1.6.0", compiler: "1.6.0", cli: "1.6.0" },
        installed: { core: "1.6.0", compiler: "1.5.0", cli: "1.6.0" },
      });
      registry.publish(...releases);
      const { diagnostics } = await checkWithChoices(app, {
        cli: cli("1.6.0"),
        releases: registryReleases({ default: { url: registry.url } }),
      });
      expect(diagnostics.map((d) => [d.code, d.choices])).toEqual([
        [
          "ONYX2003",
          {
            status: "computed",
            choices: [
              {
                kind: "coordinated",
                older: false,
                title: "Pin Core, the compiler and the CLI exactly to 1.6.0, then run bun install",
                changes: [{ package: "@onyx/compiler", from: "1.5.0", to: "1.6.0" }],
              },
              {
                kind: "coordinated",
                older: true,
                title: "Pin Core, the compiler and the CLI exactly to 1.5.0, then run bun install",
                changes: lockstep("1.5.0", {
                  "@onyx/core": "1.6.0",
                  "@onyx/compiler": "1.6.0",
                  "@onyx/cli": "1.6.0",
                }),
              },
            ],
          },
        ],
      ]);
    });
  });
  describe("unsatisfied requirements", () => {
    const queueReleases = [
      ...toolchainReleases("1.5.0", "1.6.0"),
      onyxRelease("@acme/queue", "1.0.0", ">=1.4.0 <2.0.0"),
      onyxRelease("@acme/queue", "1.2.0", ">=1.6.0 <2.0.0"),
      onyxRelease("@acme/queue", "2.0.0", ">=1.4.0 <2.0.0"),
      onyxRelease("@acme/queue", "2.1.0", ">=1.6.0 <2.0.0"),
    ];

    test("a missing required dependency offers adding the newest release in its range that works with the installed Core", async () => {
      const diagnostics = await check(
        {
          core: "1.5.0",
          dependencies: { "@acme/jobs": "1.0.0" },
          installed: {
            "node_modules/@acme/jobs": onyxPackage("@acme/jobs", ">=1.4.0 <2.0.0", {
              peerDependencies: { "@acme/queue": "^1.0.0" },
            }),
          },
        },
        queueReleases,
      );
      expect(choicesOf(diagnostics, "ONYX2013")).toEqual({
        status: "computed",
        choices: [
          {
            kind: "individual",
            older: false,
            title: "Add @acme/queue 1.0.0, which works with the installed Core 1.5.0",
            changes: [{ package: "@acme/queue", to: "1.0.0" }],
          },
        ],
      });
    });

    test("a dependency outside its range offers a release of it inside the range, or a release of the package that requires it", async () => {
      const diagnostics = await check(
        {
          core: "1.5.0",
          dependencies: { "@acme/jobs": "1.0.0", "@acme/queue": "1.0.0" },
          installed: {
            "node_modules/@acme/jobs": onyxPackage("@acme/jobs", ">=1.4.0 <2.0.0", {
              peerDependencies: { "@acme/queue": "^2.0.0" },
            }),
            "node_modules/@acme/queue": onyxPackage("@acme/queue", ">=1.4.0 <2.0.0"),
          },
        },
        [
          ...queueReleases,
          onyxRelease("@acme/jobs", "1.0.0", ">=1.4.0 <2.0.0", {
            peerDependencies: { "@acme/queue": "^2.0.0" },
          }),
          onyxRelease("@acme/jobs", "1.1.0", ">=1.4.0 <2.0.0", {
            peerDependencies: { "@acme/queue": ">=1.0.0 <3.0.0" },
          }),
        ],
      );
      expect(choicesOf(diagnostics, "ONYX2014")).toEqual({
        status: "computed",
        choices: [
          {
            kind: "individual",
            older: false,
            title: "Update @acme/queue to 2.0.0, which works with the installed Core 1.5.0",
            changes: [{ package: "@acme/queue", from: "1.0.0", to: "2.0.0" }],
          },
          {
            kind: "individual",
            older: false,
            title: "Update @acme/jobs to 1.1.0, which works with the installed Core 1.5.0",
            changes: [{ package: "@acme/jobs", from: "1.0.0", to: "1.1.0" }],
          },
        ],
      });
    });
  });
});
