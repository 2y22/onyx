import { createHash } from "node:crypto";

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
  path: string;
  accept: string | null;
  authorization: string | null;
}

export interface FixtureRegistry {
  url: string;
  requests: RecordedRequest[];
  publish(...releases: FixtureRelease[]): void;
  publishTarball(release: FixtureRelease, bytes: Uint8Array): void;
  failWith(status: number): void;
  stop(): void;
}

const ABBREVIATED = "application/vnd.npm.install-v1+json";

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

  const publishTarball = (release: FixtureRelease, bytes: Uint8Array) => {
    const versions = packages.get(release.name) ?? new Map<string, FixtureRelease>();
    versions.set(release.version, release);
    packages.set(release.name, versions);
    const file = `/${release.name}/-/${release.name.split("/").pop()}-${release.version}.tgz`;
    tarballs.set(file, bytes);
  };
  const publish = (...more: FixtureRelease[]) => {
    for (const release of more) publishTarball(release, packageTarball(release));
  };
  publish(...releases);

  return {
    url: base,
    requests,
    publish,
    publishTarball,
    failWith(status) {
      failure = status;
    },
    stop() {
      server.stop(true);
    },
  };
}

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

function packageTarball(release: FixtureRelease): Uint8Array {
  const body = new TextEncoder().encode(`${JSON.stringify(release, null, 2)}\n`);
  const at = {
    name: 0,
    mode: 100,
    uid: 108,
    gid: 116,
    size: 124,
    mtime: 136,
    checksum: 148,
    type: 156,
    magic: 257,
    version: 263,
  };
  const header = new Uint8Array(512);
  const put = (text: string, offset: number) => header.set(new TextEncoder().encode(text), offset);
  put("package/package.json", at.name);
  put("0000644\0", at.mode);
  put("0000000\0", at.uid);
  put("0000000\0", at.gid);
  put(`${body.length.toString(8).padStart(11, "0")}\0`, at.size);
  put("00000000000\0", at.mtime);
  put("        ", at.checksum);
  put("0", at.type);
  put("ustar\0", at.magic);
  put("00", at.version);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  put(`${checksum.toString(8).padStart(6, "0")}\0 `, at.checksum);
  const padded = new Uint8Array(Math.ceil(body.length / 512) * 512);
  padded.set(body);
  const tar = new Uint8Array(512 + padded.length + 1024);
  tar.set(header);
  tar.set(padded, 512);
  return Bun.gzipSync(tar);
}

export function registryEnv(registry: Pick<FixtureRegistry, "url">): Record<string, string> {
  return {
    ...(process.env as Record<string, string>),
    BUN_CONFIG_REGISTRY: registry.url,
    NPM_CONFIG_REGISTRY: registry.url,
    npm_config_registry: registry.url,
  };
}
