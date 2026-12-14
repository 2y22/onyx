// PROTOTYPE — throwaway. In-process timing, paired and interleaved, plus boundary costs.
import { decoders, libs } from "./decoders";
import { single, batch } from "./corpus";

function time(fn: () => unknown, ms: number): number {
  let n = 0; const t0 = Bun.nanoseconds();
  while (Bun.nanoseconds() - t0 < ms * 1e6) { for (let i = 0; i < 20; i++) fn(); n += 20; }
  return (Bun.nanoseconds() - t0) / n / 1000;
}
const payloads: [string, Uint8Array, "single" | "import"][] = [
  ["single", single(), "single"], ["batch 10", batch(10), "import"], ["batch 100", batch(100), "import"],
  ["batch 1000", batch(1000), "import"], ["batch 10000", batch(10000), "import"],
];
const REPS = Number(process.env.REPS ?? 7);
const names = Object.keys(decoders);
let sink: any;
for (const [name, b, mode] of payloads) { const ref = decoders.ts(b, mode); for (const d of names) if (!Bun.deepEquals(decoders[d](b, mode), ref, true)) throw new Error(`${d} differs on ${name}`); }
console.log("large-input parity ok");
for (const [name, b, mode] of payloads) {
  for (const d of names) for (let i = 0; i < 300; i++) sink = decoders[d](b, mode);
  const res: Record<string, number[]> = Object.fromEntries(names.map((n) => [n, []]));
  for (let r = 0; r < REPS; r++) for (const d of (r % 2 ? names : [...names].reverse())) {
    Bun.gc(true);
    res[d].push(time(() => (sink = decoders[d](b, mode)), name.includes("10000") ? 400 : 150));
  }
  const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
  console.log(`${name.padEnd(12)} ${names.map((d) => `${d}=${med(res[d]).toFixed(2)}µs`).join("  ")}  ${names.filter((d) => d !== "ts").map((d) => `ts/${d}=${(med(res.ts) / med(res[d])).toFixed(2)}x`).join(" ")}`);
}
for (const [n, lib] of Object.entries(libs)) {
  const b = batch(100), out = new Uint8Array(b.length), small = single();
  console.log(`${n} boundary: empty=${(time(() => lib.empty(), 200) * 1000).toFixed(0)}ns  touch(bytes)=${(time(() => lib.touch(small), 200) * 1000).toFixed(0)}ns  copy 19KB=${(time(() => lib.copy(b, out), 200) * 1000).toFixed(0)}ns`);
}
// Split native cost: add-on call alone vs JS glue (decode text + build instances).
for (const [n, lib] of Object.entries(libs)) {
  for (const [name, b, mode] of payloads.slice(1, 4)) {
    const tape = new Int32Array(1 << 20);
    const call = time(() => lib.decode(b, mode === "import" ? 1 : 0, tape), 200);
    console.log(`${n} ${name}: add-on call ${call.toFixed(2)}µs of total (see above)`);
  }
}
