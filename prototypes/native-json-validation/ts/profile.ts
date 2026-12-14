// PROTOTYPE — throwaway. Phase profile of the optimized TypeScript path.
import { decodeBaseline } from "./baseline";
import { single, batch } from "./corpus";

const fatal = new TextDecoder("utf-8", { fatal: true });
function time(fn: () => unknown, minMs = 300): number {
  for (let i = 0; i < 200; i++) fn();
  let n = 0; const t0 = Bun.nanoseconds();
  while (Bun.nanoseconds() - t0 < minMs * 1e6) { for (let i = 0; i < 50; i++) fn(); n += 50; }
  return (Bun.nanoseconds() - t0) / n / 1000; // µs
}
const payloads: [string, Uint8Array, "single" | "import"][] = [
  ["single", single(), "single"],
  ["batch 10", batch(10), "import"],
  ["batch 100", batch(100), "import"],
  ["batch 1000", batch(1000), "import"],
  ["batch 10000", batch(10000), "import"],
];
console.log("payload      bytes     decode µs  parse µs  full µs  validate+construct µs");
for (const [name, b, mode] of payloads) {
  const text = fatal.decode(b);
  let sink: any;
  const tDec = time(() => (sink = fatal.decode(b)));
  const tParse = time(() => (sink = JSON.parse(text)));
  const tFull = time(() => (sink = decodeBaseline(b, mode)));
  if (decodeBaseline(b, mode).status !== 200) throw new Error("invalid payload");
  console.log(`${name.padEnd(12)} ${String(b.length).padStart(8)} ${tDec.toFixed(2).padStart(10)} ${tParse.toFixed(2).padStart(9)} ${tFull.toFixed(2).padStart(8)} ${(tFull - tDec - tParse).toFixed(2).padStart(10)}`);
}
