// Release metadata from the package registry the Application is configured to install from:
// every published version of a package, whether it is a prerelease, and the ranges it declares.
// Upgrade choices (#259), the release matrix, `onyx upgrade` and starter templates read releases
// through a `ReleaseSource`, so a verdict never needs the network and tests use a fixture registry.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import semver from "semver";

/** One published release of a package, as its registry describes it. */
export interface Release {
  name: string;
  version: string;
  prerelease: boolean;
  /** The Core Range it declares: its peer dependency on Core (ADR-0009). */
  coreRange: string | undefined;
  dependencies: Readonly<Record<string, string>>;
  optionalDependencies: Readonly<Record<string, string>>;
  peerDependencies: Readonly<Record<string, string>>;
  peerDependenciesMeta: Readonly<Record<string, { optional?: boolean }>>;
  /** The registry's deprecation message, if the release is deprecated. */
  deprecated: string | undefined;
  /** The release's manifest as published, for fields this model doesn't name. */
  manifest: Readonly<Record<string, unknown>>;
}

/** Where releases come from. Each source reads a package at most once. */
export interface ReleaseSource {
  /** Every published release of `name`, oldest first; none when the registry doesn't publish it. */
  releases(name: string): Promise<readonly Release[]>;
}

/** The registry could not be read, so nothing can be said about published releases. */
export class RegistryUnavailable extends Error {
  constructor(
    readonly url: string,
    reason: string,
  ) {
    super(`The package registry at ${url} could not be read: ${reason}`);
    this.name = "RegistryUnavailable";
  }
}

export interface RegistryEndpoint {
  /** Always ends in a slash. */
  url: string;
  token?: string;
}

/** The registries Bun installs the Application from. */
export interface RegistryConfig {
  default: RegistryEndpoint;
  /** By scope, such as `@acme`. A scoped package is read from its scope's registry. */
  scopes?: Record<string, RegistryEndpoint>;
}

export const PUBLIC_REGISTRY = "https://registry.npmjs.org/";
const CORE = "@onyx/core";

/**
 * Reads the registry configuration as Bun resolves it for an install in `projectDir`. The
 * default registry is, from strongest: `BUN_CONFIG_REGISTRY`, `NPM_CONFIG_REGISTRY`,
 * `npm_config_registry`, the project's bunfig.toml, the user's bunfig.toml, the project's
 * .npmrc, the user's .npmrc, then the public npm registry. A scope's registry beats the default.
 */
export function readRegistryConfig(
  projectDir: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): RegistryConfig {
  const home = env.HOME;
  const xdg = env.XDG_CONFIG_HOME;
  // Weakest first, so a stronger source overwrites.
  const layers: Layer[] = [
    ...(home ? [npmrc(join(home, ".npmrc"), env)] : []),
    npmrc(join(projectDir, ".npmrc"), env),
    ...(home ? [bunfig(join(xdg ?? home, ".bunfig.toml"), env)] : []),
    bunfig(join(projectDir, "bunfig.toml"), env),
  ];
  let defaultEndpoint: RegistryEndpoint = { url: PUBLIC_REGISTRY };
  const scopes: Record<string, RegistryEndpoint> = {};
  const tokens: Record<string, string> = {};
  for (const layer of layers) {
    if (layer.default) defaultEndpoint = layer.default;
    Object.assign(scopes, layer.scopes);
    Object.assign(tokens, layer.tokens);
  }
  const fromEnv = env.BUN_CONFIG_REGISTRY || env.NPM_CONFIG_REGISTRY || env.npm_config_registry;
  if (fromEnv) defaultEndpoint = { url: withSlash(fromEnv) };
  if (env.BUN_CONFIG_TOKEN) defaultEndpoint = { ...defaultEndpoint, token: env.BUN_CONFIG_TOKEN };

  // An .npmrc `//host/path/:_authToken` applies to every registry under that path.
  const authorize = (endpoint: RegistryEndpoint): RegistryEndpoint => {
    if (endpoint.token) return endpoint;
    const bare = endpoint.url.replace(/^https?:/, "");
    const token = Object.entries(tokens).find(([prefix]) => bare.startsWith(prefix))?.[1];
    return token ? { ...endpoint, token } : endpoint;
  };
  const config: RegistryConfig = { default: authorize(defaultEndpoint) };
  if (Object.keys(scopes).length > 0) {
    config.scopes = Object.fromEntries(
      Object.entries(scopes).map(([scope, endpoint]) => [scope, authorize(endpoint)]),
    );
  }
  return config;
}

export interface RegistryOptions {
  /** How long one request may take before the registry counts as unreachable. */
  timeoutMs?: number;
}

/** Reads releases over the npm registry protocol, once per package. */
export function registryReleases(
  config: RegistryConfig,
  options: RegistryOptions = {},
): ReleaseSource {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const cache = new Map<string, Promise<readonly Release[]>>();
  const read = async (name: string): Promise<readonly Release[]> => {
    const endpoint = endpointFor(config, name);
    const url = `${endpoint.url}${name.replace("/", "%2f")}`;
    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          accept: "application/json",
          ...(endpoint.token ? { authorization: `Bearer ${endpoint.token}` } : {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new RegistryUnavailable(
        endpoint.url,
        error instanceof Error ? error.message : String(error),
      );
    }
    if (response.status === 404) return [];
    if (!response.ok)
      throw new RegistryUnavailable(endpoint.url, `${url} answered HTTP ${response.status}`);
    let packument: unknown;
    try {
      packument = await response.json();
    } catch {
      throw new RegistryUnavailable(endpoint.url, `${url} did not answer with JSON`);
    }
    return releasesOf(name, record(record(packument).versions));
  };
  return {
    releases(name) {
      let releases = cache.get(name);
      if (!releases) {
        releases = read(name);
        cache.set(name, releases);
      }
      return releases;
    },
  };
}

function releasesOf(name: string, versions: Record<string, unknown>): Release[] {
  const releases: Release[] = [];
  for (const [version, value] of Object.entries(versions)) {
    if (!semver.valid(version)) continue;
    const manifest = record(value);
    const peerDependencies = strings(manifest.peerDependencies);
    releases.push({
      name,
      version,
      prerelease: semver.prerelease(version) !== null,
      coreRange: peerDependencies[CORE],
      dependencies: strings(manifest.dependencies),
      optionalDependencies: strings(manifest.optionalDependencies),
      peerDependencies,
      peerDependenciesMeta: record(
        manifest.peerDependenciesMeta,
      ) as Release["peerDependenciesMeta"],
      deprecated: typeof manifest.deprecated === "string" ? manifest.deprecated : undefined,
      manifest,
    });
  }
  return releases.sort((a, b) => semver.compare(a.version, b.version));
}

function endpointFor(config: RegistryConfig, name: string): RegistryEndpoint {
  const scope = name.startsWith("@") ? name.slice(0, name.indexOf("/")) : undefined;
  return (scope && config.scopes?.[scope]) || config.default;
}

interface Layer {
  default?: RegistryEndpoint;
  scopes: Record<string, RegistryEndpoint>;
  /** .npmrc auth tokens by `//host/path/` prefix. */
  tokens: Record<string, string>;
}

function bunfig(path: string, env: Readonly<Record<string, string | undefined>>): Layer {
  const layer: Layer = { scopes: {}, tokens: {} };
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return layer;
  }
  let install: Record<string, unknown>;
  try {
    install = record((Bun.TOML.parse(text) as Record<string, unknown>).install);
  } catch {
    return layer;
  }
  const endpoint = (value: unknown): RegistryEndpoint | undefined => {
    if (typeof value === "string" && value) return { url: withSlash(expand(value, env)) };
    const table = record(value);
    if (typeof table.url !== "string" || !table.url) return undefined;
    const token = typeof table.token === "string" ? expand(table.token, env) : "";
    return { url: withSlash(expand(table.url, env)), ...(token ? { token } : {}) };
  };
  const main = endpoint(install.registry);
  if (main) layer.default = main;
  for (const [scope, value] of Object.entries(record(install.scopes))) {
    const scoped = endpoint(value);
    if (scoped) layer.scopes[scope.startsWith("@") ? scope : `@${scope}`] = scoped;
  }
  return layer;
}

function npmrc(path: string, env: Readonly<Record<string, string | undefined>>): Layer {
  const layer: Layer = { scopes: {}, tokens: {} };
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return layer;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([^#;=\s][^=]*?)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    const [, key = "", raw = ""] = match;
    const value = expand(raw.replace(/^"(.*)"$/, "$1"), env);
    if (key === "registry" && value) layer.default = { url: withSlash(value) };
    else if (key.endsWith(":registry") && key.startsWith("@") && value)
      layer.scopes[key.slice(0, -":registry".length)] = { url: withSlash(value) };
    else if (key.startsWith("//") && key.endsWith(":_authToken") && value)
      layer.tokens[key.slice(0, -":_authToken".length)] = value;
  }
  return layer;
}

/** Expands `$NAME` and `${NAME}` from the environment, as Bun does in bunfig and .npmrc. */
function expand(value: string, env: Readonly<Record<string, string | undefined>>): string {
  return value.replace(/\$\{(\w+)\}|\$(\w+)/g, (_, braced, bare) => env[braced ?? bare] ?? "");
}

function withSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function strings(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(record(value)).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}
