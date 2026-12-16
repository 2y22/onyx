const CLOSED = "http://127.0.0.1:9/";
const REGISTRY_ENV = {
  BUN_CONFIG_REGISTRY: CLOSED,
  NPM_CONFIG_REGISTRY: CLOSED,
  npm_config_registry: CLOSED,
};
Object.assign(process.env, REGISTRY_ENV);

// Bun.spawn doesn't inherit changes to process.env, so give every spawn the closed registry.
type Options = { env?: Record<string, string | undefined> } & Record<string, unknown>;
const offline = (options: Options | undefined): Options => ({
  ...options,
  env: { ...REGISTRY_ENV, ...(options?.env ?? process.env) },
});
type AnySpawn = (first: unknown, options?: Options) => unknown;
const wrap = <F>(spawn: F): F => {
  const call = spawn as unknown as AnySpawn;
  const wrapped: AnySpawn = (first, options) =>
    Array.isArray(first) ? call(first, offline(options)) : call(offline(first as Options));
  return wrapped as unknown as F;
};
Bun.spawn = wrap(Bun.spawn);
Bun.spawnSync = wrap(Bun.spawnSync);

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const realFetch = globalThis.fetch;
const guardedFetch = (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!LOOPBACK.has(url.hostname)) {
    return Promise.reject(
      new Error(`Tests must not contact ${url.hostname}; use the fixture registry.`),
    );
  }
  return realFetch(input, init);
};
globalThis.fetch = Object.assign(guardedFetch, realFetch);
