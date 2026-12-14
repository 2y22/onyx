// PROTOTYPE — throwaway. One Onyx-like Application: POST /users and POST /users/import.
// DECODER selects the implementation under test; everything else is identical.
import { decoders } from "./decoders";
import { CreateUser, ImportUsers } from "./contract";

const decode = decoders[process.env.DECODER ?? "ts"];
if (!decode) throw new Error(`unknown DECODER ${process.env.DECODER}`);
let seq = 0;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

class UserService {
  create(u: CreateUser) { return { id: `u-${++seq}`, email: u.email, first_name: u.firstName }; }
  import(r: ImportUsers) { let n = 0; for (const u of r.users) n += u.age > 0 ? 1 : 0; return { imported: n }; }
}
const service = new UserService();

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  maxRequestBodySize: 8 * 1024 * 1024,
  routes: {
    "/users": {
      POST: async (req) => {
        const r = decode(await req.bytes(), "single");
        return r.status === 200 ? json(201, service.create(r.value)) : json(r.status, { errors: r.errors, truncated: r.truncated });
      },
    },
    "/users/import": {
      POST: async (req) => {
        const r = decode(await req.bytes(), "import");
        return r.status === 200 ? json(201, service.import(r.value)) : json(r.status, { errors: r.errors, truncated: r.truncated });
      },
    },
    "/noop": { POST: async (req) => { await req.bytes(); return json(201, { ok: true }); } },
  },
});
console.log(`listening ${server.port} decoder=${process.env.DECODER ?? "ts"}`);
