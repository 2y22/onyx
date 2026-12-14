// PROTOTYPE — throwaway. Paired analysis of results/e2e.jsonl against the gates in
// "When is a Rust or Zig component worth shipping?" (2y22/onyx#15).
const rows = (await Bun.file(`${import.meta.dir}/../results/e2e.jsonl`).text()).trim().split("\n").map((l) => JSON.parse(l));
const payloads = ["single", "batch10", "batch100", "batch1000"];
const natives = ["rust", "zig"];
const COMPARISONS = payloads.length * natives.length * 2; // rps + p99
const alpha = 0.05 / COMPARISONS;
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
function ci(logs: number[]): [number, number, number] {
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const boots: number[] = [];
  for (let i = 0; i < 20000; i++) boots.push(mean(logs.map(() => logs[Math.floor(rnd() * logs.length)])));
  boots.sort((a, b) => a - b);
  const q = (p: number) => boots[Math.min(boots.length - 1, Math.floor(p * boots.length))];
  return [Math.exp(mean(logs)), Math.exp(q(alpha / 2)), Math.exp(q(1 - alpha / 2))];
}
const pct = (x: number) => `${x >= 1 ? "+" : ""}${((x - 1) * 100).toFixed(1)}%`;
console.log(`adjusted alpha = 0.05/${COMPARISONS}; bootstrap percentile intervals over paired repetitions\n`);
console.log("payload    ts rps (median)  lang  rps change [adjusted CI]          gate ≥+10%   p99 change [adjusted CI]       gate ≤-15%   errors");
for (const p of payloads) {
  const reps = [...new Set(rows.map((r) => r.rep))];
  const get = (d: string, rep: number) => rows.find((r) => r.payload === p && r.decoder === d && r.rep === rep)?.r;
  const tsRps = reps.map((k) => get("ts", k)?.rps).filter(Boolean).sort((a, b) => a - b);
  for (const n of natives) {
    const pairs = reps.map((k) => [get("ts", k), get(n, k)]).filter(([a, b]) => a && b);
    const [g, lo, hi] = ci(pairs.map(([a, b]) => Math.log(b.rps / a.rps)));
    const [g2, lo2, hi2] = ci(pairs.map(([a, b]) => Math.log(b.p99 / a.p99)));
    const bad = pairs.some(([a, b]) => a.okRate < 1 || b.okRate < 1);
    console.log(`${p.padEnd(10)} ${tsRps[tsRps.length >> 1].toFixed(0).padStart(10)}       ${n.padEnd(5)} ${pct(g).padStart(7)} [${pct(lo)}, ${pct(hi)}]`.padEnd(70) + `${lo >= 1.1 ? "PASS" : "fail"}`.padEnd(13) + `${pct(g2).padStart(7)} [${pct(lo2)}, ${pct(hi2)}]`.padEnd(31) + `${hi2 <= 0.85 ? "PASS" : "fail"}`.padEnd(13) + (bad ? "non-201 seen" : "none") + `  (n=${pairs.length})`);
  }
}
// Rust vs Zig head to head
console.log("\nrust vs zig (rps, paired):");
for (const p of payloads) {
  const reps = [...new Set(rows.map((r) => r.rep))];
  const get = (d: string, rep: number) => rows.find((r) => r.payload === p && r.decoder === d && r.rep === rep)?.r;
  const pairs = reps.map((k) => [get("zig", k), get("rust", k)]).filter(([a, b]) => a && b);
  const [g, lo, hi] = ci(pairs.map(([a, b]) => Math.log(b.rps / a.rps)));
  console.log(`${p.padEnd(10)} rust vs zig ${pct(g)} [${pct(lo)}, ${pct(hi)}]`);
}
