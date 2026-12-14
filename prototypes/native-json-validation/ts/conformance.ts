// PROTOTYPE — throwaway. Conformance before timing: every decoder must match the
// expected corpus outcome, produce real class instances, and agree with the
// baseline under differential fuzzing.
import { cases, enc, user, batch } from "./corpus";
import { decoders } from "./decoders";
import { Address, CreateUser, ImportUsers } from "./contract";

function shape(r: any): any {
  if (r.status !== 200) return { status: r.status, truncated: r.truncated, errors: r.errors.map((e: any) => [e.path, e.code]) };
  return { status: 200, value: r.value };
}
function checkClasses(v: any): string | null {
  const u = (x: any) => x instanceof CreateUser && x.address instanceof Address && x.constructor === CreateUser;
  if (v instanceof ImportUsers) return v.users.every(u) ? null : "users not CreateUser instances";
  return u(v) ? null : "not a CreateUser instance";
}

let failures = 0;
const names = Object.keys(decoders);
for (const c of cases) {
  const body = typeof c.body === "string" ? enc(c.body) : c.body;
  const ref = shape(decoders.ts(body, c.mode));
  for (const name of names) {
    const r = decoders[name](body, c.mode);
    const got = shape(r);
    let why: string | null = null;
    if (got.status !== c.status) why = `status ${got.status} != ${c.status}`;
    else if (c.errors && Bun.deepEquals(got.errors, c.errors) === false) why = `errors ${JSON.stringify(got.errors)}`;
    else if (c.truncated !== undefined && got.truncated !== c.truncated) why = `truncated ${got.truncated}`;
    else if (!Bun.deepEquals(got, ref, true)) why = `differs from baseline: ${JSON.stringify(got).slice(0, 300)}`;
    else if (r.status === 200) why = checkClasses((r as any).value);
    if (why) { failures++; console.log(`FAIL [${name}] ${c.name}: ${why}`); }
  }
}
console.log(`corpus: ${cases.length} cases x ${names.length} decoders, ${failures} failures`);

// Differential fuzz: random byte edits of valid and invalid documents.
let seed = 12345;
const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) >>> 0) % n);
const alphabet = enc(`{}[],:"\\ 0123456789-+.eEtrufalsn@xé😀u`);
const seeds = [...cases.map((c) => (typeof c.body === "string" ? enc(c.body) : c.body)), enc(JSON.stringify(user(3))), batch(3)].filter((b) => b.length < 5000);
const N = Number(process.env.FUZZ ?? 20000);
let fuzzFail = 0;
for (let i = 0; i < N; i++) {
  const src = seeds[rnd(seeds.length)];
  const b = Array.from(src);
  const edits = 1 + rnd(4);
  for (let e = 0; e < edits; e++) {
    const p = rnd(b.length + 1);
    const op = rnd(3);
    if (op === 0) b.splice(p, 1);
    else if (op === 1) b.splice(p, 0, alphabet[rnd(alphabet.length)]);
    else b[p] = alphabet[rnd(alphabet.length)];
  }
  const body = new Uint8Array(b);
  const mode = i % 2 ? "import" : "single";
  const ref = shape(decoders.ts(body, mode));
  for (const name of names) {
    if (name === "ts") continue;
    const got = shape(decoders[name](body, mode));
    if (!Bun.deepEquals(got, ref, true)) {
      if (fuzzFail++ < 10) console.log(`FUZZ [${name}] ${mode} ${JSON.stringify(new TextDecoder().decode(body))}\n  ts:  ${JSON.stringify(ref).slice(0, 300)}\n  got: ${JSON.stringify(got).slice(0, 300)}`);
    }
  }
}
console.log(`fuzz: ${N} mutated documents, ${fuzzFail} disagreements`);
process.exit(failures + fuzzFail ? 1 : 0);
