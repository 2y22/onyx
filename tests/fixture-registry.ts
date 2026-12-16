// The local fixture registry: an npm-protocol registry on 127.0.0.1, served by Bun.serve from
// fixture releases held in memory. Tests that need published releases (#259 upgrade choices,
// the release matrix, `onyx upgrade`, starter templates) read them from here, never from the
// public registry. It serves what `bun install`, `bun add` and `bun pm view` request: the full
// packument (accept: application/json), the abbreviated one (application/vnd.npm.install-v1+json)
// and each release's tarball, with sha512 integrity.
import { createHash } from "node:crypto";

/** One published release: its package.json, which may carry any further manifest field. */
export interface FixtureRelease {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  [field: string]: unknown;
}

export interface RecordedRequest {
  method: string;
  /** The path as requested, such as `/@acme%2fadapter`. */
  path: string;
  accept: string | null;
  authorization: string | null;
}

export interface FixtureRegistry {
  /** The registry's base URL, ending in a slash. */
  url: string;
  /** Every request served so far, in order. */
  requests: RecordedRequest[];
  /** Publishes more releases. */
  publish(...releases: FixtureRelease[]): void;
  /** Answers every later request with this HTTP status. */
  failWith(status: number): void;
  /** Stops serving, so later requests fail to connect. */
  stop(): void;
}

const ABBREVIATED = "application/vnd.npm.install-v1+json";

/** Starts a fixture registry on a free loopback port. Stop it in `afterEach`. */
export function startFixtureRegistry(releases: FixtureRelease[] = []): FixtureRegistry {
  const packages = new Map<string, Map<string, FixtureRelease>>();
  const tarballs = new Map<string, Uint8Array>();
  const requests: RecordedRequest[] = [];
  let failure: number | undefined;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request): Response {
      const url = new URL(request.url);
      requests.push({
        method: request.method,
        path: url.pathname,
        accept: request.headers.get("accept"),
        authorization: request.headers.get("authorization"),
      });
      if (failure !== undefined) return new Response("fixture failure", { status: failure });
      const path = decodeURIComponent(url.pathname);
      const tarball = tarballs.get(path);
      if (tarball)
        return new Response(tarball, { headers: { "content-type": "application/octet-stream" } });
      const versions = packages.get(path.slice(1));
      if (!versions) return Response.json({ error: "Not found" }, { status: 404 });
      const abbreviated = request.headers.get("accept")?.includes(ABBREVIATED) ?? false;
      return new Response(JSON.stringify(packument(path.slice(1), versions)), {
        headers: { "content-type": abbreviated ? ABBREVIATED : "application/json" },
      });
    },
  });
  const base: string = `http://127.0.0.1:${server.port}/`;

  const packument = (name: string, versions: Map<string, FixtureRelease>): unknown => {
    const all = [...versions.keys()].sort(Bun.semver.order);
    const stable = all.filter((v) => !v.includes("-"));
    const next = all.at(-1);
    return {
      name,
      "dist-tags": {
        ...(stable.length ? { latest: stable.at(-1) } : {}),
        ...(next?.includes("-") ? { next } : {}),
      },
      versions: Object.fromEntries(
        all.map((v): [string, unknown] => {
          const release = versions.get(v) as FixtureRelease;
          const file = `/${name}/-/${name.split("/").pop()}-${v}.tgz`;
          const bytes = tarballs.get(file) as Uint8Array;
          return [
            v,
            {
              ...release,
              dist: {
                tarball: new URL(file.slice(1), base).href,
                integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
                shasum: createHash("sha1").update(bytes).digest("hex"),
              },
            },
          ];
        }),
      ),
    };
  };

  const publish = (...more: FixtureRelease[]) => {
    for (const release of more) {
      const versions = packages.get(release.name) ?? new Map<string, FixtureRelease>();
      versions.set(release.version, release);
      packages.set(release.name, versions);
      const file = `/${release.name}/-/${release.name.split("/").pop()}-${release.version}.tgz`;
      tarballs.set(file, packageTarball(release));
    }
  };
  publish(...releases);

  return {
    url: base,
    requests,
    publish,
    failWith(status) {
      failure = status;
    },
    stop() {
      server.stop(true);
    },
  };
}

/** Core, the compiler and the CLI published together at each version, as lockstep releases. */
export function toolchainReleases(...versions: string[]): FixtureRelease[] {
  return versions.flatMap((version): FixtureRelease[] => [
    { name: "@onyx/core", version },
    { name: "@onyx/compiler", version, dependencies: { "@onyx/core": version } },
    {
      name: "@onyx/cli",
      version,
      dependencies: { "@onyx/core": version, "@onyx/compiler": version },
    },
  ]);
}

/** An Onyx package release: one that declares its Core Range as a peer dependency on Core. */
export function onyxRelease(
  name: string,
  version: string,
  coreRange: string,
  extra: Partial<FixtureRelease> = {},
): FixtureRelease {
  return {
    name,
    version,
    ...extra,
    peerDependencies: { "@onyx/core": coreRange, ...extra.peerDependencies },
  };
}

/** A gzipped tar holding `package/package.json`, which is all a fixture release ships. */
function packageTarball(release: FixtureRelease): Uint8Array {
  const body = new TextEncoder().encode(`${JSON.stringify(release, null, 2)}\n`);
  const header = new Uint8Array(512);
  const put = (text: string, offset: number) => header.set(new TextEncoder().encode(text), offset);
  put("package/package.json", 0);
  put("0000644\0", 100); // mode
  put("0000000\0", 108); // uid
  put("0000000\0", 116); // gid
  put(`${body.length.toString(8).padStart(11, "0")}\0`, 124); // size
  put("00000000000\0", 136); // mtime: fixed, so tarballs are reproducible
  put("        ", 148); // checksum placeholder
  put("0", 156); // regular file
  put("ustar\0", 257);
  put("00", 263);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  put(`${checksum.toString(8).padStart(6, "0")}\0 `, 148);
  const padded = new Uint8Array(Math.ceil(body.length / 512) * 512);
  padded.set(body);
  const tar = new Uint8Array(512 + padded.length + 1024);
  tar.set(header);
  tar.set(padded, 512);
  return Bun.gzipSync(tar);
}

/**
 * The environment for a spawned bun or onyx process that reads `registry`, as the default
 * registry. Tests run with the public registry replaced by a closed port (tests/offline.ts), and
 * the environment beats bunfig.toml and .npmrc, so a test names its fixture registry here.
 */
export function registryEnv(registry: Pick<FixtureRegistry, "url">): Record<string, string> {
  return {
    ...(process.env as Record<string, string>),
    BUN_CONFIG_REGISTRY: registry.url,
    NPM_CONFIG_REGISTRY: registry.url,
    npm_config_registry: registry.url,
  };
}
