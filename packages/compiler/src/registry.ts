import { readFileSync } from "node:fs";
import { join } from "node:path";
import semver from "semver";
import { CORE } from "./toolchain.ts";

export interface Release {
  name: string;
  version: string;
  prerelease: boolean;
  coreRange: string | undefined;
  dependencies: Readonly<Record<string, string>>;
  optionalDependencies: Readonly<Record<string, string>>;
  peerDependencies: Readonly<Record<string, string>>;
  peerDependenciesMeta: Readonly<Record<string, { optional?: boolean }>>;
  deprecated: string | undefined;
  manifest: Readonly<Record<string, unknown>>;
}

export interface ReleaseSource {
  releases(name: string): Promise<readonly Release[]>;
}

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
  url: string;
  token?: string;
}

export interface RegistryConfig {
  default: RegistryEndpoint;
  scopes?: Record<string, RegistryEndpoint>;
}

export const PUBLIC_REGISTRY = "https://registry.npmjs.org/";

export function readRegistryConfig(
  projectDir: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): RegistryConfig {
  const home = env.HOME;
  const xdg = env.XDG_CONFIG_HOME;
  // Bun reads .npmrc, then bunfig.toml, then the environment, each overriding the last.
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
  timeoutMs?: number;
}

export function registryReleases(
  config: RegistryConfig,
  options: RegistryOptions = {},
): ReleaseSource {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const cache = new Map<string, Promise<readonly Release[]>>();
  const failed = new Map<string, RegistryUnavailable>();
  const read = async (name: string): Promise<readonly Release[]> => {
    const endpoint = endpointFor(config, name);
    const failure = failed.get(endpoint.url);
    if (failure) throw failure;
    try {
      return await fetchReleases(name, endpoint);
    } catch (error) {
      if (error instanceof RegistryUnavailable) failed.set(endpoint.url, error);
      throw error;
    }
  };
  const fetchReleases = async (
    name: string,
    endpoint: RegistryEndpoint,
  ): Promise<readonly Release[]> => {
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
