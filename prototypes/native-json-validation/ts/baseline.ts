// PROTOTYPE — throwaway. The "best equivalent optimized TypeScript": what the Onyx
// compiler would generate for the contracts in contract.ts. Bun's native
// TextDecoder + JSON.parse, then direct, schema-specialized checks and
// construction. No runtime schema interpretation.
import {
  Address, CreateUser, ImportUsers, INVALID_JSON, MAX_DEPTH, TOO_DEEP,
  finish, type Decoded, type Mode, type Segment, type ValidationError,
} from "./contract";

const fatal = new TextDecoder("utf-8", { fatal: true });

class Ctx {
  errors: ValidationError[] | null = null;
  deep = false;
  add(path: Segment[], code: string) {
    (this.errors ??= []).push({ source: "body", path, code });
  }
}

// Wrong-typed or unknown values are never consumed by the contract, so only they
// need a structural depth walk. Declared structure is at most 4 levels deep.
function depthOk(v: unknown, d: number): boolean {
  if (typeof v !== "object" || v === null) return true;
  if (d > MAX_DEPTH) return false;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) if (!depthOk(v[i], d + 1)) return false;
  } else {
    for (const k in v) if (!depthOk((v as any)[k], d + 1)) return false;
  }
  return true;
}

function wrongType(c: Ctx, v: unknown, d: number, path: Segment[]) {
  if (v === null) c.add(path, "null_not_allowed");
  else {
    if (!depthOk(v, d)) c.deep = true;
    c.add(path, "invalid_type");
  }
}

// Unicode code points, as JavaScript counts them (lone surrogates count once).
function cpLen(s: string): number {
  let n = s.length;
  for (let i = 0; i < s.length - 1; i++) {
    const u = s.charCodeAt(i);
    if (u >= 0xd800 && u <= 0xdbff) {
      const w = s.charCodeAt(i + 1);
      if (w >= 0xdc00 && w <= 0xdfff) { n--; i++; }
    }
  }
  return n;
}

function lenCheck(c: Ctx, s: string, min: number, max: number, path: Segment[]) {
  const u = s.length; // UTF-16 units: cp <= u <= 2*cp
  if (u >= min * 2 && u <= max) return;
  const n = cpLen(s);
  if (n < min) c.add(path, "too_small");
  else if (n > max) c.add(path, "too_large");
}

function isEmail(s: string): boolean {
  // Prototype rule shared by every implementation: local@label(.label)+ where no
  // part contains '@', a code unit <= 0x20, and labels contain no '.'.
  const at = s.indexOf("@");
  if (at <= 0) return false;
  for (let i = 0; i < at; i++) if (s.charCodeAt(i) <= 0x20) return false;
  let labels = 0, run = 0;
  for (let i = at + 1; i < s.length; i++) {
    const u = s.charCodeAt(i);
    if (u === 0x2e) { if (run === 0) return false; labels++; run = 0; }
    else if (u === 0x40 || u <= 0x20) return false;
    else run++;
  }
  return run > 0 && labels >= 1;
}

function isPostal(s: string): boolean {
  if (s.length !== 5) return false;
  for (let i = 0; i < 5; i++) {
    const u = s.charCodeAt(i);
    if (u < 0x30 || u > 0x39) return false;
  }
  return true;
}

function unknowns(c: Ctx, o: any, known: (k: string) => boolean, d: number, path: Segment[]) {
  let extra: string[] | null = null;
  for (const k in o) if (!known(k)) (extra ??= []).push(k);
  if (extra === null) return;
  for (const k of extra) {
    if (!depthOk(o[k], d + 1)) c.deep = true;
    c.add([...path, k], "unknown_field");
  }
}

const addressKnown = (k: string) => k === "city" || k === "postal_code";
const userKnown = (k: string) =>
  k === "email" || k === "age" || k === "first_name" || k === "address" || k === "tags" || k === "password";

function vAddress(c: Ctx, o: any, d: number, path: Segment[]): Address | null {
  const before = c.errors?.length ?? 0;
  const city = o.city;
  if (city === undefined) c.add([...path, "city"], "required");
  else if (typeof city !== "string") wrongType(c, city, d + 1, [...path, "city"]);
  else lenCheck(c, city, 2, 100, [...path, "city"]);
  const pc = o.postal_code;
  if (pc === undefined) c.add([...path, "postal_code"], "required");
  else if (typeof pc !== "string") wrongType(c, pc, d + 1, [...path, "postal_code"]);
  else if (!isPostal(pc)) c.add([...path, "postal_code"], "pattern_mismatch");
  unknowns(c, o, addressKnown, d, path);
  if ((c.errors?.length ?? 0) !== before) return null;
  const a = new Address();
  a.city = city;
  a.postalCode = pc;
  return a;
}

function vUser(c: Ctx, o: any, d: number, path: Segment[]): CreateUser | null {
  const before = c.errors?.length ?? 0;

  const email = o.email;
  if (email === undefined) c.add([...path, "email"], "required");
  else if (typeof email !== "string") wrongType(c, email, d + 1, [...path, "email"]);
  else {
    if (email.length > 254 && cpLen(email) > 254) c.add([...path, "email"], "too_large");
    if (!isEmail(email)) c.add([...path, "email"], "invalid_email");
  }

  const age = o.age;
  if (age === undefined) c.add([...path, "age"], "required");
  else if (typeof age !== "number" || !Number.isInteger(age)) wrongType(c, age, d + 1, [...path, "age"]);
  else if (age < 18) c.add([...path, "age"], "too_small");
  else if (age > 120) c.add([...path, "age"], "too_large");

  const first = o.first_name;
  if (first === undefined) c.add([...path, "first_name"], "required");
  else if (typeof first !== "string") wrongType(c, first, d + 1, [...path, "first_name"]);
  else lenCheck(c, first, 1, 100, [...path, "first_name"]);

  const addr = o.address;
  let address: Address | null = null;
  if (addr === undefined) c.add([...path, "address"], "required");
  else if (typeof addr !== "object" || addr === null || Array.isArray(addr)) wrongType(c, addr, d + 1, [...path, "address"]);
  else address = vAddress(c, addr, d + 1, [...path, "address"]);

  const tags = o.tags;
  if (tags !== undefined) {
    if (!Array.isArray(tags)) wrongType(c, tags, d + 1, [...path, "tags"]);
    else if (tags.length > 10) { if (!depthOk(tags, d + 1)) c.deep = true; c.add([...path, "tags"], "too_large"); }
    else {
      for (let i = 0; i < tags.length; i++) {
        const t = tags[i];
        if (typeof t !== "string") { wrongType(c, t, d + 2, [...path, "tags", i]); continue; }
        lenCheck(c, t, 1, 32, [...path, "tags", i]);
        for (let j = 0; j < i; j++) {
          if (tags[j] === t) { c.add([...path, "tags", i], "duplicate_item"); break; }
        }
      }
    }
  }

  const pw = o.password;
  if (pw === undefined) c.add([...path, "password"], "required");
  else if (typeof pw !== "string") wrongType(c, pw, d + 1, [...path, "password"]);
  else lenCheck(c, pw, 12, Infinity, [...path, "password"]);

  unknowns(c, o, userKnown, d, path);
  if ((c.errors?.length ?? 0) !== before) return null;
  const u = new CreateUser();
  u.email = email;
  u.age = age;
  u.firstName = first;
  u.address = address!;
  if (tags !== undefined) u.tags = tags; // JSON.parse output is fresh and owned
  u.password = pw;
  return u;
}

function vImport(c: Ctx, o: any): ImportUsers | null {
  const users = o.users;
  let out: CreateUser[] | null = null;
  if (users === undefined) c.add(["users"], "required");
  else if (!Array.isArray(users)) wrongType(c, users, 2, ["users"]);
  else if (users.length < 1) c.add(["users"], "too_small");
  else if (users.length > 10000) { if (!depthOk(users, 2)) c.deep = true; c.add(["users"], "too_large"); }
  else {
    out = new Array(users.length);
    for (let i = 0; i < users.length; i++) {
      const u = users[i];
      if (typeof u !== "object" || u === null || Array.isArray(u)) { wrongType(c, u, 3, ["users", i]); continue; }
      out[i] = vUser(c, u, 3, ["users", i])!;
    }
  }
  unknowns(c, o, (k) => k === "users", 1, []);
  if (c.errors !== null) return null;
  const r = new ImportUsers();
  r.users = out!;
  return r;
}

export function decodeBaseline(bytes: Uint8Array, mode: Mode): Decoded<CreateUser | ImportUsers> {
  let root: unknown;
  try {
    root = JSON.parse(fatal.decode(bytes));
  } catch (e) {
    // A stack overflow in JSON.parse can only come from nesting far beyond MAX_DEPTH.
    return e instanceof RangeError ? TOO_DEEP : INVALID_JSON;
  }
  const c = new Ctx();
  let value: CreateUser | ImportUsers | null = null;
  if (typeof root !== "object" || root === null || Array.isArray(root)) {
    if (!depthOk(root, 1)) return TOO_DEEP;
    c.add([], root === null ? "null_not_allowed" : "invalid_type");
  } else {
    value = mode === "single" ? vUser(c, root, 1, []) : vImport(c, root);
  }
  if (c.deep) return TOO_DEEP;
  if (c.errors !== null) return finish(c.errors, mode);
  return { status: 200, value: value! };
}
