// Usage: bun run release:bump <major|minor|patch|x.y.z>
// Moves Core, the compiler and the CLI to one new exact version together, and refreshes bun.lock.
import { join } from "node:path";
import { bumpLockstep } from "./lockstep.ts";

const [bump] = process.argv.slice(2);
if (!bump) {
  console.error("Usage: bun run release:bump <major|minor|patch|x.y.z>");
  process.exit(1);
}
try {
  console.log(
    `Core, compiler and CLI are now at ${bumpLockstep(join(import.meta.dir, ".."), bump)}.`,
  );
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
