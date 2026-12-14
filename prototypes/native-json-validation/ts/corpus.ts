// PROTOTYPE — throwaway. Payload generators and the conformance corpus.

export function user(i: number, tags = 3): any {
  const u: any = {
    email: `user${i}@example.com`,
    age: 18 + (i % 90),
    first_name: i % 7 === 0 ? `Zoë ${i}` : `Name${i}`,
    address: { city: i % 5 === 0 ? "São Paulo" : "Springfield", postal_code: String(10000 + (i % 89999)) },
    password: `correct-horse-${i}-battery`,
  };
  if (tags > 0) u.tags = Array.from({ length: tags }, (_, t) => `tag-${t}-${i % 13}`);
  return u;
}

export const enc = (s: string) => new TextEncoder().encode(s);
export const single = (i = 1) => enc(JSON.stringify(user(i)));
export const batch = (n: number) => enc(JSON.stringify({ users: Array.from({ length: n }, (_, i) => user(i)) }));

const base = user(1);
const j = (o: unknown) => JSON.stringify(o);
const withUser = (patch: Record<string, unknown>) => j({ ...base, ...patch });
const without = (k: string) => { const o = { ...base }; delete o[k]; return j(o); };
const deep = (n: number) => "[".repeat(n) + "]".repeat(n);

type E = [path: (string | number)[], code: string];
export interface Case {
  name: string;
  mode: "single" | "import";
  body: string | Uint8Array;
  status: 200 | 400 | 413 | 422;
  errors?: E[];
  truncated?: boolean;
}

export const cases: Case[] = [
  { name: "valid user", mode: "single", body: j(base), status: 200 },
  { name: "valid user without optional tags", mode: "single", body: without("tags"), status: 200 },
  { name: "valid user, empty tags", mode: "single", body: withUser({ tags: [] }), status: 200 },
  { name: "valid batch of 50", mode: "import", body: batch(50), status: 200 },
  { name: "whitespace everywhere", mode: "single", body: JSON.stringify(base, null, "\t") + "\n \r", status: 200 },
  { name: "escapes decode", mode: "single", body: withUser({ first_name: "A\"\\\/\b\f\n\r\té\u{1F600}" }), status: 200 },
  { name: "\\u escapes and surrogate pair", mode: "single", body: j(base).replace(`"Name1"`, `"\\u0041\\ud83d\\ude00\\u00e9"`), status: 200 },
  { name: "lone surrogate escape counts once", mode: "single", body: j(base).replace(`"Name1"`, `"\\ud800"`), status: 200 },
  { name: "integer as 1e1 exponent is 10", mode: "single", body: j(base).replace(`"age":19`, `"age":2e1`), status: 200 },
  { name: "integer written 19.0", mode: "single", body: j(base).replace(`"age":19`, `"age":19.0`), status: 200 },
  { name: "duplicate key, last wins (valid)", mode: "single", body: j(base).replace(`"age":19`, `"age":"x","age":19`), status: 200 },
  { name: "duplicate key, last wins (invalid)", mode: "single", body: j(base).replace(`"age":19`, `"age":19,"age":"x"`), status: 422, errors: [[["age"], "invalid_type"]] },
  { name: "emoji counts as one code point", mode: "single", body: withUser({ first_name: "😀" }), status: 200 },
  { name: "city of 2 emoji passes min 2", mode: "single", body: withUser({ address: { city: "😀😀", postal_code: "12345" } }), status: 200 },
  { name: "city of 1 emoji fails min 2", mode: "single", body: withUser({ address: { city: "😀", postal_code: "12345" } }), status: 422, errors: [[["address", "city"], "too_small"]] },
  { name: "unknown __proto__ key", mode: "single", body: j(base).replace("{", `{"__proto__":{"x":1},`), status: 422, errors: [[["__proto__"], "unknown_field"]] },

  { name: "malformed: trailing comma", mode: "single", body: j(base).replace(/}$/, ",}"), status: 400, errors: [[[], "invalid_json"]] },
  { name: "malformed: leading zero", mode: "single", body: j(base).replace(`"age":19`, `"age":019`), status: 400, errors: [[[], "invalid_json"]] },
  { name: "malformed: raw control char in string", mode: "single", body: withUser({ first_name: "a" }).replace(`"a"`, `"a\u0001"`), status: 400, errors: [[[], "invalid_json"]] },
  { name: "malformed: trailing garbage", mode: "single", body: j(base) + "x", status: 400, errors: [[[], "invalid_json"]] },
  { name: "malformed: bad escape", mode: "single", body: withUser({ first_name: "a" }).replace(`"a"`, `"\\x"`), status: 400, errors: [[[], "invalid_json"]] },
  { name: "malformed: invalid UTF-8", mode: "single", body: new Uint8Array([...new TextEncoder().encode(j(base).slice(0, -2)), 0xff, 0x22, 0x7d]), status: 400, errors: [[[], "invalid_json"]] },
  { name: "malformed: empty body", mode: "single", body: "", status: 400, errors: [[[], "invalid_json"]] },
  { name: "malformed: lone minus", mode: "single", body: j(base).replace(`"age":19`, `"age":-`), status: 400, errors: [[[], "invalid_json"]] },

  { name: "depth 64 in unknown field is allowed", mode: "single", body: j(base).replace("{", `{"x":${deep(63)},`), status: 422, errors: [[["x"], "unknown_field"]] },
  { name: "depth 65 in unknown field", mode: "single", body: j(base).replace("{", `{"x":${deep(64)},`), status: 413, errors: [[[], "max_depth_exceeded"]] },
  { name: "depth 65 in wrong-typed tag", mode: "single", body: j(base).replace(`"tags":[`, `"tags":[${deep(63)},`), status: 413, errors: [[[], "max_depth_exceeded"]] },
  { name: "depth 100000 (stack-overflow territory)", mode: "single", body: deep(100000), status: 413, errors: [[[], "max_depth_exceeded"]] },

  { name: "root is array", mode: "single", body: "[]", status: 422, errors: [[[], "invalid_type"]] },
  { name: "root is null", mode: "single", body: "null", status: 422, errors: [[[], "null_not_allowed"]] },
  { name: "missing everything", mode: "single", body: "{}", status: 422, errors: [[["email"], "required"], [["age"], "required"], [["first_name"], "required"], [["address"], "required"], [["password"], "required"]] },
  {
    name: "many errors in canonical order, input order scrambled",
    mode: "single",
    body: j({ zz: 1, password: "short", tags: ["a", "", "a", 5], address: { postal_code: "1234x", extra: true }, age: 12.5, first_name: null, email: "nope", aa: [] }),
    status: 422,
    errors: [
      [["email"], "invalid_email"],
      [["age"], "invalid_type"],
      [["first_name"], "null_not_allowed"],
      [["address", "city"], "required"],
      [["address", "postal_code"], "pattern_mismatch"],
      [["address", "extra"], "unknown_field"],
      [["tags", 1], "too_small"],
      [["tags", 2], "duplicate_item"],
      [["tags", 3], "invalid_type"],
      [["password"], "too_small"],
      [["aa"], "unknown_field"],
      [["zz"], "unknown_field"],
    ],
  },
  { name: "email too long and invalid", mode: "single", body: withUser({ email: "x".repeat(255) }), status: 422, errors: [[["email"], "too_large"], [["email"], "invalid_email"]] },
  { name: "email edge: dot-leading domain label", mode: "single", body: withUser({ email: "a@.b.c" }), status: 422, errors: [[["email"], "invalid_email"]] },
  { name: "email edge: trailing dot", mode: "single", body: withUser({ email: "a@b.c." }), status: 422, errors: [[["email"], "invalid_email"]] },
  { name: "email edge: space in local", mode: "single", body: withUser({ email: "a b@c.d" }), status: 422, errors: [[["email"], "invalid_email"]] },
  { name: "email edge: unicode ok", mode: "single", body: withUser({ email: "zoë@exämple.de" }), status: 200 },
  { name: "age bounds", mode: "single", body: withUser({ age: 121 }), status: 422, errors: [[["age"], "too_large"]] },
  { name: "age 1e400 is Infinity, not finite", mode: "single", body: j(base).replace(`"age":19`, `"age":1e400`), status: 422, errors: [[["age"], "invalid_type"]] },
  { name: "age as string", mode: "single", body: withUser({ age: "19" }), status: 422, errors: [[["age"], "invalid_type"]] },
  { name: "address as array", mode: "single", body: withUser({ address: [] }), status: 422, errors: [[["address"], "invalid_type"]] },
  { name: "tags over max skip elements", mode: "single", body: withUser({ tags: Array.from({ length: 11 }, () => 1) }), status: 422, errors: [[["tags"], "too_large"]] },
  { name: "tags null", mode: "single", body: withUser({ tags: null }), status: 422, errors: [[["tags"], "null_not_allowed"]] },
  { name: "password 11 chars", mode: "single", body: withUser({ password: "12345678901" }), status: 422, errors: [[["password"], "too_small"]] },

  { name: "import: empty users", mode: "import", body: j({ users: [] }), status: 422, errors: [[["users"], "too_small"]] },
  { name: "import: element not object", mode: "import", body: j({ users: [user(0), 3, user(2)] }), status: 422, errors: [[["users", 1], "invalid_type"]] },
  {
    name: "import: error truncation at 20",
    mode: "import",
    body: j({ users: Array.from({ length: 8 }, () => ({ ...base, age: 1, password: "x", email: "bad" })) }),
    status: 422,
    truncated: true,
    errors: Array.from({ length: 8 }, (_, i): E[] => [[["users", i, "email"], "invalid_email"], [["users", i, "age"], "too_small"], [["users", i, "password"], "too_small"]]).flat().slice(0, 20),
  },
  { name: "import: unknown root field after users errors", mode: "import", body: j({ x: 1, users: [{ ...base, age: 5 }] }), status: 422, errors: [[["users", 0, "age"], "too_small"], [["x"], "unknown_field"]] },
];
cases.push(
  { name: "unknown keys named like Object.prototype members", mode: "single", body: j(base).replace("{", `{"toString":1,"constructor":2,"__proto__":3,`), status: 422, errors: [[["__proto__"], "unknown_field"], [["constructor"], "unknown_field"], [["toString"], "unknown_field"]] },
  { name: "duplicate unknown key reported once", mode: "single", body: j(base).replace("{", `{"zz":1,"zz":2,`), status: 422, errors: [[["zz"], "unknown_field"]] },
  { name: "escaped key matches declared field", mode: "single", body: j(base).replace(`"age"`, `"\\u0061ge"`), status: 200 },
  { name: "UTF-8 BOM prefix is stripped", mode: "single", body: new Uint8Array([0xef, 0xbb, 0xbf, ...enc(j(base))]), status: 200 },
  { name: "escaped tag equals raw tag (duplicate)", mode: "single", body: withUser({ tags: ["é"] }).replace(`["é"]`, `["é","\\u00e9"]`), status: 422, errors: [[["tags", 1], "duplicate_item"]] },
  { name: "deep value inside over-long tags still 413", mode: "single", body: withUser({ tags: Array.from({ length: 11 }, () => 1) }).replace(`"tags":[`, `"tags":[${deep(70)},`), status: 413, errors: [[[], "max_depth_exceeded"]] },
);
