// PROTOTYPE — throwaway. Glue shared by both native add-ons: one call per body,
// then build class instances from the returned tape of UTF-16 offsets.
import {
  Address, CreateUser, ImportUsers, INVALID_JSON, TOO_DEEP, finish,
  type Decoded, type Mode, type Segment, type ValidationError,
} from "./contract";

export interface NativeLib {
  decode(bytes: Uint8Array, mode: number, tape: Int32Array): number;
  empty(): number;
  touch(bytes: Uint8Array): number;
  copy(bytes: Uint8Array, out: Uint8Array): number;
}

const FIELDS = ["email", "age", "first_name", "address", "tags", "password", "city", "postal_code", "users"];
const CODES = ["required", "null_not_allowed", "invalid_type", "unknown_field", "too_small", "too_large", "pattern_mismatch", "invalid_email", "duplicate_item"];
const REC = 19;
const loose = new TextDecoder(); // input already validated as UTF-8 by the add-on

export function nativeDecoder(lib: NativeLib) {
  let tape = new Int32Array(1 << 16);
  return function decode(bytes: Uint8Array, mode: Mode): Decoded<CreateUser | ImportUsers> {
    const m = mode === "import" ? 1 : 0;
    let st = lib.decode(bytes, m, tape);
    while (st === 4) { tape = new Int32Array(tape.length * 2); st = lib.decode(bytes, m, tape); }
    if (st === 2) return INVALID_JSON;
    if (st === 3) return TOO_DEEP;
    const text = loose.decode(bytes);
    const t = tape;
    const str = (i: number): string => (t[i + 2] ? JSON.parse(text.slice(t[i] - 1, t[i + 1] + 1)) : text.slice(t[i], t[i + 1]));
    if (st === 1) {
      const errors: ValidationError[] = [];
      let o = 1;
      for (let n = t[0]; n > 0; n--) {
        const code = CODES[t[o]], nseg = t[o + 1];
        o += 2;
        const path: Segment[] = [];
        for (let s = 0; s < nseg; s++, o += 4) {
          const k = t[o];
          path.push(k === 0 ? FIELDS[t[o + 1]] : k === 1 ? t[o + 1] : str(o + 1));
        }
        errors.push({ source: "body", path, code });
      }
      // Duplicate unknown keys collapse to one error, as JSON.parse keeps one key.
      return finish<never>(dedupAll(errors), mode);
    }
    const user = (r: number): CreateUser => {
      const u = new CreateUser();
      u.email = str(r + 1);
      u.age = t[r + 4];
      u.firstName = str(r + 5);
      const a = new Address();
      a.city = str(r + 8);
      a.postalCode = str(r + 11);
      u.address = a;
      const nt = t[r + 17];
      if (nt >= 0) {
        const tags = new Array<string>(nt);
        for (let i = 0, p = t[r + 18]; i < nt; i++, p += 3) tags[i] = str(p);
        u.tags = tags;
      }
      u.password = str(r + 14);
      return u;
    };
    if (m === 0) return { status: 200, value: user(t[1]) };
    const n = t[0];
    const users = new Array<CreateUser>(n);
    for (let i = 0, r = t[1]; i < n; i++, r = t[r]) users[i] = user(r);
    const out = new ImportUsers();
    out.users = users;
    return { status: 200, value: out };
  };
}

function dedupAll(errors: ValidationError[]): ValidationError[] {
  const seen = new Set<string>();
  return errors.filter((e) => { const k = e.code + "\0" + JSON.stringify(e.path); if (seen.has(k)) return false; seen.add(k); return true; });
}

export function load(path: string): NativeLib {
  return require(path) as NativeLib;
}
