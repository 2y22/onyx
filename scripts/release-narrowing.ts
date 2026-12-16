import { join } from "node:path";
import {
  checkCoreRangeNarrowing,
  isBounded,
  readRegistryConfig,
  registryReleases,
} from "../packages/compiler/src/index.ts";

const dir = process.argv[2];
if (!dir) {
  console.error("Usage: bun run release:narrowing <dir>");
  process.exit(2);
}
const { name, version, peerDependencies } = await Bun.file(join(dir, "package.json")).json();
const coreRange = peerDependencies?.["@onyx/core"];
if (typeof coreRange !== "string" || !isBounded(coreRange)) {
  console.error(`Release blocked. ${name} ${version} needs a bounded Core Range.`);
  process.exit(1);
}
const previous = await checkCoreRangeNarrowing(
  { name, version, coreRange },
  registryReleases(readRegistryConfig(process.cwd())),
);
if (previous) {
  console.error(
    `Release blocked. ${name} ${version} (${coreRange}) narrows the Core Range of ${name} ${previous.version} (${previous.coreRange}). Restore support or release a new major.`,
  );
  process.exit(1);
}
