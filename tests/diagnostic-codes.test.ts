import { expect, test } from "bun:test";
import { join } from "node:path";
import { DiagnosticCode } from "../packages/compiler/src/index.ts";

const catalog = await Bun.file(join(import.meta.dir, "..", "docs", "diagnostics.md")).text();
const documented = [...catalog.matchAll(/^\| `(ONYX\d{4})` \|/gm)].map((m) => m[1]);

test("every diagnostic code is unique, well formed and documented in docs/diagnostics.md", () => {
  const codes = Object.values(DiagnosticCode);
  expect(new Set(codes).size).toBe(codes.length);
  for (const code of codes) expect(code).toMatch(/^ONYX\d{4}$/);
  expect(documented.toSorted()).toEqual(codes.toSorted());
});
