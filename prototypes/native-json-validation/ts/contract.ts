// PROTOTYPE — throwaway. Decision prototype for "Do Rust or Zig beat optimized
// TypeScript on a representative Onyx workload?" (2y22/onyx#46). Never merge.
//
// The Request Contracts below stand in for what the Onyx compiler would read:
//
//   class Address    { city: StringLength<2,100>; postalCode: WireName<"postal_code", Pattern<"^[0-9]{5}$">> }
//   class CreateUser { email: Email & MaxLength<254>; age: Integer<18,120>;
//                      firstName: WireName<"first_name", StringLength<1,100>>; address: Address;
//                      tags?: StringLength<1,32>[] & MaxItems<10> & UniqueItems; password: MinLength<12> }
//   class ImportUsers { users: CreateUser[] & MinItems<1> & MaxItems<10000> }

export class Address {
  city!: string;
  postalCode!: string;
}

export class CreateUser {
  email!: string;
  age!: number;
  firstName!: string;
  address!: Address;
  tags?: string[];
  password!: string;
}

export class ImportUsers {
  users!: CreateUser[];
}

export type Segment = string | number;
export interface ValidationError {
  source: "body";
  path: Segment[];
  code: string;
}

export type Decoded<T> =
  | { status: 200; value: T }
  | { status: 400 | 413 | 422; errors: ValidationError[]; truncated: boolean };

export const ERROR_LIMIT = 20;
export const MAX_DEPTH = 64;

// Declaration order of wire names per contract. Canonical error order sorts
// path segments by declaration index, then array index, then unknown names
// (UTF-16 order) after all declared fields.
type C = { order: Record<string, number>; child: Record<string, C | undefined>; item?: C };
const USER: C = { order: { email: 0, age: 1, first_name: 2, address: 3, tags: 4, password: 5 }, child: {} };
const ADDRESS: C = { order: { city: 0, postal_code: 1 }, child: {} };
USER.child.address = ADDRESS;
USER.child.tags = { order: {}, child: {} };
const IMPORT: C = { order: { users: 0 }, child: { users: { order: {}, child: {}, item: USER } } };

const ord = (c: C | undefined, k: string) => (c && Object.hasOwn(c.order, k) ? c.order[k] : undefined);

// Shared by the TypeScript baseline and the native glue: both produce errors and
// then order them canonically so every implementation reports identical output.
export function compareErrors(root: C, a: ValidationError, b: ValidationError): number {
  const n = Math.min(a.path.length, b.path.length);
  let cur: C | undefined = root;
  for (let i = 0; i < n; i++) {
    const x = a.path[i], y = b.path[i];
    if (x === y) {
      cur = typeof x === "number" ? cur?.item : cur && Object.hasOwn(cur.child, x) ? cur.child[x] : undefined;
      continue;
    }
    if (typeof x === "number" && typeof y === "number") return x - y;
    const dx = ord(cur, x as string), dy = ord(cur, y as string);
    if (dx !== undefined && dy !== undefined) return dx - dy;
    if (dx !== undefined) return -1;
    if (dy !== undefined) return 1;
    return (x as string) < (y as string) ? -1 : 1;
  }
  return a.path.length - b.path.length;
}

export function finish<T>(errors: ValidationError[], mode: Mode): Decoded<T> {
  const root = mode === "import" ? IMPORT : USER;
  errors.sort((a, b) => compareErrors(root, a, b)); // stable
  const truncated = errors.length > ERROR_LIMIT;
  if (truncated) errors.length = ERROR_LIMIT;
  return { status: 422, errors, truncated };
}

export const INVALID_JSON: Decoded<never> = {
  status: 400,
  errors: [{ source: "body", path: [], code: "invalid_json" }],
  truncated: false,
};
export const TOO_DEEP: Decoded<never> = {
  status: 413,
  errors: [{ source: "body", path: [], code: "max_depth_exceeded" }],
  truncated: false,
};

export type Mode = "single" | "import";
