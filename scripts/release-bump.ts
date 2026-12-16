// Usage: bun run release:bump <major|minor|patch|x.y.z> [notes.json]
// Moves Core, the compiler and the CLI to one new exact version together, and refreshes bun.lock.
import { bumpLockstep } from "./lockstep.ts";

const [bump, file] = process.argv.slice(2);
if (!bump) {
  console.error("Usage: bun run release:bump <major|minor|patch|x.y.z> [notes.json]");
  process.exit(1);
}
try {
  console.log(
    `Core, compiler and CLI are now at ${bumpLockstep(process.cwd(), bump, file ? await Bun.file(file).json() : {})}.`,
  );
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
