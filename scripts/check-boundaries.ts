import { join } from "node:path";
import { checkBoundaries, checkStandalone } from "./boundaries.ts";

const root = join(import.meta.dir, "..");
const violations = checkBoundaries(root);
if (violations.length === 0) violations.push(...checkStandalone(root));
for (const { rule, message } of violations) console.error(`error[${rule}]: ${message}`);
if (violations.length > 0) process.exit(1);
console.log("Every workspace package stays within the package boundaries.");
