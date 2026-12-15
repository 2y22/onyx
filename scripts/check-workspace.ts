// Fails when Core, the compiler and the CLI leave lockstep. Run by `bun run verify`.
import { join } from "node:path";
import { checkWorkspace } from "./lockstep.ts";

const diagnostics = checkWorkspace(join(import.meta.dir, ".."), { bunVersion: Bun.version });
for (const { code, message } of diagnostics) console.error(`error[${code}]: ${message}`);
if (diagnostics.length > 0) process.exit(1);
console.log("Core, compiler and CLI are in lockstep.");
