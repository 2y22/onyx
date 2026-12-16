// Fails when a workspace package crosses a package boundary (docs/package-boundaries.md).
// Run by `bun run verify`.
import { join } from "node:path";
import { checkBoundaries, checkStandalone } from "./boundaries.ts";

const root = join(import.meta.dir, "..");
const violations = checkBoundaries(root);
// Loading each package alone only means something once its manifest and imports are in bounds.
if (violations.length === 0) violations.push(...checkStandalone(root));
for (const { rule, message } of violations) console.error(`error[${rule}]: ${message}`);
if (violations.length > 0) process.exit(1);
console.log("Every workspace package stays within the package boundaries.");
