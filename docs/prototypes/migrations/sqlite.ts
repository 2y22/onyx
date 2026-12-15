// PROTOTYPE — throwaway. Real SQLite via bun:sqlite. Issue #160, experiments 1, 2 and 4.
import { Database } from "bun:sqlite";
import { HISTORY, SQLITE_COVERAGE, diff, isClean, ms, show, sqliteSnapshot, sqliteTokens } from "./schema";

const dir = process.env.SQLITE_DIR ?? ".";
const out = (s = "") => console.log(s);
const title = (s: string) => out(`\n=== ${s} ===`);
const err = (f: () => unknown) => { try { f(); return "(no error)"; } catch (e: any) { return e.message; } };

const history = [
  `create table users (
     id integer primary key autoincrement,
     email text not null,
     nickname text,
     age integer constraint users_age_check check (age >= 0),
     created_at integer not null default (unixepoch() * 1000),
     constraint users_email_key unique (email));`,
  `create table orders (
     id integer primary key,
     user_id integer not null constraint orders_user_fk references users (id) on delete cascade,
     total_cents integer not null);
   create index orders_user_idx on orders (user_id);`,
  `create trigger users_email_lower after insert on users begin
     update users set email = lower(new.email) where id = new.id; end;
   create view big_spenders as select u.id, u.email, sum(o.total_cents) total
     from users u join orders o on o.user_id = u.id group by u.id;`,
];

let n = 0;
function db(fileLabel: string, upTo = history.length): Database {
  const d = new Database(`${dir}/PROTOTYPE-wipe-me-${fileLabel}-${n++}.sqlite`, { create: true });
  d.run("pragma foreign_keys = on");
  d.run(`create table ${HISTORY} (id integer primary key, status text not null)`);
  history.slice(0, upTo).forEach((m, i) => d.transaction(() => { d.run(m); d.run(`insert into ${HISTORY} values (?, 'applied')`, [i + 1]); })());
  return d;
}
function shadow(): Database {
  const d = new Database(":memory:");
  d.run(`create table ${HISTORY} (id integer primary key, status text not null)`);
  for (const m of history) d.run(m);
  return d;
}

// ---------------------------------------------------------------- 1. drift
function driftExperiment() {
  title("SQLite 1. Exact drift: live catalog vs replayed history");
  out(`  coverage: ${SQLITE_COVERAGE.join(", ")}`);
  const cases: [string, string, string][] = [
    ["clean", "", "no drift"],
    ["hotfix index", "create index users_created_idx on users (created_at)", "extra index"],
    ["check re-spelled via rebuild", "", "token-normalised: no drift"],
    ["unique constraint renamed via rebuild", "", "name lives only in table text"],
    ["column added", "alter table users add column locale text", "column + table text"],
    ["sequence advanced", "insert into users (email) values ('x@x.test'); delete from users", "high-water mark"],
  ];
  for (const [label, change, note] of cases) {
    const live = db("drift");
    if (label.startsWith("check re-spelled")) rebuildUsers(live, history[0].replace("check (age >= 0)", "CHECK(age>=0)").replace(/\s+/g, " "));
    else if (label.startsWith("unique constraint renamed")) rebuildUsers(live, history[0].replace("users_email_key", "users_email_unique"));
    else if (change) live.run(change);
    const t0 = performance.now();
    const expected = sqliteSnapshot(shadow());
    const shadowCost = ms(t0);
    const t1 = performance.now();
    const d = diff(expected, sqliteSnapshot(live));
    out(`\n  [${label}] (${note})  drift=${!isClean(d)}  shadow replay+snapshot ${shadowCost}, live snapshot ${ms(t1)}`);
    out(show(d));
    live.close();
  }
  out(`\n  catalog view of the table-level unique constraint 'users_email_key':`);
  const live = db("names");
  out(`    index_list(users): ${JSON.stringify(live.query("select name, origin from pragma_index_list('users')").all())}`);
  live.run("insert into users (email, age) values ('a@x.test', 1)");
  out(`    duplicate insert:  ${err(() => live.run("insert into users (email, age) values ('a@x.test', 1)"))}`);
  out(`    check violation:   ${err(() => live.run("insert into users (email, age) values ('b@x.test', -1)"))}`);
  live.run("create unique index users_nickname_key on users (nickname)");
  live.run("insert into users (email, nickname) values ('c@x.test', 'n')");
  out(`    named unique index violation: ${err(() => live.run("insert into users (email, nickname) values ('d@x.test', 'n')"))}`);
  live.close();

  out("\n  cost at scale (synthetic history in :memory:):");
  for (const n of [50, 200]) {
    const t0 = performance.now();
    const d = new Database(":memory:");
    for (let i = 0; i < n; i++) d.run(`create table t${i} (id integer primary key, a text not null, b int, c integer default 0,
      d integer not null default 0 check (d in (0, 1)), ref integer ${i ? `references t${i - 1} (id)` : ""}); create index t${i}_ref_idx on t${i} (ref);`);
    const replay = ms(t0);
    const t1 = performance.now();
    const s = sqliteSnapshot(d);
    out(`    N=${n}: replay ${replay}; snapshot ${ms(t1)} (${s.size} facts)`);
  }
}

// ---------------------------------------------------------------- 2. handwritten replay
function replayExperiment() {
  title("SQLite 2. Handwritten SQL replayed on a disposable copy vs declared target");
  const cases: [string, string][] = [
    ["rename (native)", "alter table users rename column nickname to display_name"],
    ["drop + add (native)", "alter table users drop column nickname; alter table users add column display_name text"],
  ];
  for (const [label, sqlText] of cases) {
    const t0 = performance.now();
    const base = shadow();
    base.run("insert into users (email, nickname) values ('ada@x.test', 'Ada'), ('bob@x.test', 'Bob')");
    const before = sqliteSnapshot(base);
    const disposable = Database.deserialize(base.serialize()); // in-memory copy
    disposable.run(sqlText);
    const d = diff(before, sqliteSnapshot(disposable));
    const vals = (disposable.query("select display_name v from users order by id").all() as any[]).map((r) => r.v);
    out(`\n  [${label}] ${ms(t0)}  rename probe: ${JSON.stringify(vals)}`);
    out(`    schema delta keys: ${[...d.onlyExpected.map((k) => "-" + k), ...d.onlyLive.map((k) => "+" + k), ...d.changed.map((c) => "~" + c[0])].join(", ")}`);
  }
}

// ---------------------------------------------------------------- 4. table rebuild
const usersV2 = `create table users_new (
  id integer primary key autoincrement,
  email text not null,
  nickname text not null default '',
  age integer constraint users_age_check check (age >= 13),
  created_at integer not null default (unixepoch() * 1000),
  constraint users_email_key unique (email))`;

// The careful procedure from https://sqlite.org/lang_altertable.html#otheralter plus the sequence copy.
function rebuildUsers(d: Database, newCreate: string, copy = "id, email, nickname, age, created_at", select = copy): string {
  const fkWas = (d.query("pragma foreign_keys").get() as any).foreign_keys;
  d.run("pragma foreign_keys = off"); // no effect inside a transaction, so it must wrap it
  try {
    d.run("begin immediate");
    try {
      const deps = d.query(`select type, name, sql from sqlite_schema where sql is not null and
        ((tbl_name = 'users' and type in ('index','trigger')) or type = 'view')`).all() as any[];
      for (const v of deps.filter((x) => x.type === "view")) d.run(`drop view ${v.name}`);
      const create = newCreate.replace(/create table users\b/i, "create table users_new");
      d.run(create);
      d.run(`insert into users_new (${copy}) select ${select} from users`);
      const seq = d.query("select seq from sqlite_sequence where name = 'users'").get() as any;
      d.run("drop table users");
      d.run("alter table users_new rename to users");
      if (seq) d.run("update sqlite_sequence set seq = max(seq, ?) where name = 'users'", [seq.seq]);
      for (const x of deps) d.run(x.sql);
      const bad = d.query("pragma foreign_key_check").all();
      if (bad.length) throw new Error(`foreign_key_check: ${JSON.stringify(bad.slice(0, 3))}`);
      d.run("commit");
      return "committed";
    } catch (e: any) { d.run("rollback"); return `rolled back: ${e.message}`; }
  } finally { d.run(`pragma foreign_keys = ${fkWas}`); }
}

function naiveRebuild(d: Database, dropViews = false): string {
  return err(() => d.transaction(() => {
    if (dropViews) d.run("drop view big_spenders");
    d.run(usersV2);
    d.run("insert into users_new select id, email, coalesce(nickname, ''), age, created_at from users");
    d.run("drop table users");
    d.run("alter table users_new rename to users");
  })());
}

function seed(d: Database, users: number) {
  const t0 = performance.now();
  d.transaction(() => {
    const u = d.prepare("insert into users (email, nickname, age) values (?, ?, ?)");
    for (let i = 1; i <= users; i++) u.run(`u${i}@x.test`, i % 3 ? `n${i}` : null, 13 + (i % 60));
    const o = d.prepare("insert into orders (user_id, total_cents) values (?, ?)");
    for (let i = 1; i <= users * 2; i++) o.run(1 + (i % users), i);
    d.run(`delete from users where id > ${users - 5}`); // cascades; leaves a higher AUTOINCREMENT high-water mark
  })();
  return ms(t0);
}

function state(d: Database) {
  const one = (q: string) => Object.values(d.query(q).get() as any)[0];
  let h = 0n;
  for (const r of d.query("select id, email, coalesce(nickname, ''), age, created_at from users order by id").values()) h ^= BigInt(Bun.hash(JSON.stringify(r)));
  for (const r of d.query("select id, user_id, total_cents from orders order by id").values()) h ^= BigInt(Bun.hash(JSON.stringify(r)));
  return {
    users: one("select count(*) from users"), orders: one("select count(*) from orders"),
    checksum: h.toString(16).slice(0, 12),
    seq: one("select seq from sqlite_sequence where name = 'users'"),
    objects: (d.query("select type || ' ' || name n from sqlite_schema where tbl_name in ('users','orders','big_spenders') order by 1").all() as any[]).map((r) => r.n).join(", "),
    fkErrors: d.query("pragma foreign_key_check").all().length,
    fkPragma: (d.query("pragma foreign_keys").get() as any).foreign_keys,
  };
}
const fmt = (s: ReturnType<typeof state>) =>
  `users=${s.users} orders=${s.orders} checksum=${s.checksum} sqlite_sequence=${s.seq} fk_errors=${s.fkErrors} foreign_keys=${s.fkPragma}\n      objects: ${s.objects}`;

function rebuildExperiment() {
  title("SQLite 4. Table rebuild: nickname NOT NULL default '', age check >= 13");
  const N = 100_000;
  const rows = "nickname -> coalesce(nickname, '')";

  out(`\n  a) naive rebuild inside one transaction, foreign_keys = on`);
  const a = db("naive");
  out(`     seed ${N} users / ${2 * N} orders: ${seed(a, N)}`);
  out(`     before: ${fmt(state(a))}`);
  out(`     result: ${naiveRebuild(a)}`);
  out(`     after:  ${fmt(state(a))}`);
  a.close();

  out(`\n  b) naive rebuild, view dropped first, foreign_keys = on`);
  const b = db("naive-noview");
  seed(b, N);
  out(`     before: ${fmt(state(b))}`);
  out(`     result: ${naiveRebuild(b, true)}`);
  out(`     after:  ${fmt(state(b))}`);
  b.close();

  out(`\n  c) naive rebuild, view dropped first, foreign_keys = off (no dependency or sequence handling)`);
  const b2 = db("naive-off");
  seed(b2, N);
  out(`     before: ${fmt(state(b2))}`);
  b2.run("pragma foreign_keys = off");
  out(`     result: ${naiveRebuild(b2, true)}`);
  b2.run("pragma foreign_keys = on");
  out(`     after:  ${fmt(state(b2))}`);
  b2.run("insert into users (email) values ('NEW@x.test')");
  const nb = b2.query("select id, email from users where email like 'new@%' collate nocase").get() as any;
  out(`     next insert: id ${nb.id} (deleted ids were ${N - 4}..${N}), email stored as ${nb.email}`);
  b2.close();

  out(`\n  d) careful rebuild (${rows})`);
  const c = db("careful");
  seed(c, N);
  const before = state(c);
  out(`     before: ${fmt(before)}`);
  const t0 = performance.now();
  const r = rebuildUsers(c, usersV2, "id, email, nickname, age, created_at", "id, email, coalesce(nickname, ''), age, created_at");
  out(`     result: ${r} in ${ms(t0)}`);
  const after = state(c);
  out(`     after:  ${fmt(after)}`);
  // Expected target: the same migration on an empty shadow.
  const sh = shadow();
  rebuildUsers(sh, usersV2);
  const d = diff(sqliteSnapshot(sh), sqliteSnapshot(c), (k) => k.startsWith("sequence "));
  out(`     live vs shadow target (sequence ignored):`);
  out(show(d, "       "));
  out(`     check name kept:  ${err(() => c.run("insert into users (email, age) values ('kid@x.test', 5)"))}`);
  out(`     unique kept:      ${err(() => c.run("insert into users (email) values ('u1@x.test')"))}`);
  c.run("insert into users (email) values ('NEW@x.test')");
  out(`     next id: ${(c.query("select id from users where email = 'new@x.test'").get() as any)?.id} (trigger lowered email: ${!!c.query("select 1 from users where email = 'new@x.test'").get()})`);
  out(`     view works: ${err(() => c.query("select count(*) from big_spenders").get())}`);
  out(`     orders preserved: ${after.orders === before.orders}`);
  c.close();

  out(`\n  e) careful rebuild where existing data violates the new check`);
  const e = db("violating");
  seed(e, 1000);
  e.run("insert into users (email, age) values ('kid@x.test', 5)");
  const eb = state(e);
  out(`     result: ${rebuildUsers(e, usersV2, "id, email, nickname, age, created_at", "id, email, coalesce(nickname, ''), age, created_at")}`);
  const ea = state(e);
  out(`     unchanged: ${JSON.stringify(eb) === JSON.stringify(ea)}; foreign_keys restored = ${ea.fkPragma}`);
  e.close();

  out(`\n  f) rebuild cost by size (careful procedure, file-backed, default journal)`);
  for (const size of [10_000, 100_000, 500_000]) {
    const f = db(`cost${size}`);
    seed(f, size);
    const pages = (f.query("pragma page_count").get() as any).page_count;
    const t1 = performance.now();
    const res = rebuildUsers(f, usersV2, "id, email, nickname, age, created_at", "id, email, coalesce(nickname, ''), age, created_at");
    const cost = ms(t1);
    const pagesAfter = (f.query("pragma page_count").get() as any).page_count;
    out(`     users=${size}: ${res} in ${cost}; pages ${pages} -> ${pagesAfter} (freelist ${(f.query("pragma freelist_count").get() as any).freelist_count})`);
    f.close();
  }
}

driftExperiment();
replayExperiment();
rebuildExperiment();
void sqliteTokens;
