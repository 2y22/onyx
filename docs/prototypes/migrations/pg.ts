// PROTOTYPE — throwaway. Real PostgreSQL via Bun.SQL. Issue #160, experiments 1–3.
import { SQL } from "bun";
import { HISTORY, PG_COVERAGE, diff, isClean, ms, pgSnapshot, show, type Snapshot } from "./schema";

const base = process.env.DEMO_URL!;
const admin = new SQL({ url: base, max: 1 });
const urlFor = (db: string) => base.replace(/\/postgres$/, `/${db}`);
const open: SQL[] = [];

async function freshDb(name: string, template = "template0", strategy = "wal_log"): Promise<SQL> {
  await admin.unsafe(`drop database if exists ${name} with (force)`);
  await admin.unsafe(`create database ${name} template ${template} strategy ${strategy}`);
  const db = new SQL({ url: urlFor(name), max: 2 });
  open.push(db);
  return db;
}

type Migration = { id: string; sql: string };
const history: Migration[] = [
  { id: "001_users", sql: `
    create table users (
      id bigint generated always as identity primary key,
      email text not null,
      nickname text,
      age integer constraint users_age_check check (age >= 0),
      created_at timestamptz not null default now());
    alter table users add constraint users_email_key unique (email);` },
  { id: "002_orders", sql: `
    create table orders (
      id bigint generated always as identity primary key,
      user_id bigint not null constraint orders_user_fk references users (id) on delete cascade,
      total_cents bigint not null);
    create index orders_user_idx on orders (user_id);` },
  { id: "003_status", sql: `
    create type order_status as enum ('pending', 'paid');
    alter table orders add column status order_status not null default 'pending';` },
];

async function ensureHistory(db: SQL) {
  await db.unsafe(`create table if not exists ${HISTORY} (
    id text primary key, checksum text not null, status text not null,
    completed_steps int not null default 0, failed_step int, error text, updated_at timestamptz not null default now())`);
}
const checksum = (m: Migration) => Bun.hash(m.sql).toString(16);

// Transactional apply: change and history row commit together.
async function applyTx(db: SQL, m: Migration) {
  await db.begin(async (tx) => {
    await tx.unsafe(m.sql);
    await tx.unsafe(`insert into ${HISTORY} (id, checksum, status) values ($1, $2, 'applied')`, [m.id, checksum(m)]);
  });
}
async function migrated(name: string, upTo = history.length): Promise<SQL> {
  const db = await freshDb(name);
  await ensureHistory(db);
  for (const m of history.slice(0, upTo)) await applyTx(db, m);
  return db;
}

// Expected state = replay the recorded history on an empty disposable database.
async function expectedFromHistory(live: SQL, shadowName: string): Promise<{ snap: Snapshot; cost: string }> {
  const t0 = performance.now();
  const rows = (await live.unsafe(`select id from ${HISTORY} where status = 'applied' order by id`)) as any[];
  const shadow = await freshDb(shadowName);
  for (const r of rows) await shadow.unsafe(history.find((m) => m.id === r.id)!.sql);
  const snap = await pgSnapshot(shadow);
  return { snap, cost: ms(t0) };
}

const out = (s = "") => console.log(s);
const title = (s: string) => out(`\n=== ${s} ===`);
async function errOf(p: Promise<unknown>): Promise<string> {
  try { await p; return "(no error)"; } catch (e: any) { return `${e.errno ?? e.code ?? ""} ${e.message}`.trim(); }
}

// ---------------------------------------------------------------- 1. drift
async function driftExperiment() {
  title("PG 1. Exact drift: live catalog vs replayed history");
  out(`  coverage: ${PG_COVERAGE.join(", ")}`);
  const cases: [string, string, string][] = [
    ["clean", "", "no drift"],
    ["hotfix index", "create index users_created_idx on users (created_at)", "extra index"],
    ["type widened", "alter table users alter column nickname type varchar(40)", "column change"],
    ["constraint renamed", "alter table users rename constraint users_email_key to users_email_unique", "rename (constraint + index)"],
    ["check re-spelled", "alter table users drop constraint users_age_check, add constraint users_age_check CHECK(age>=0)", "canonicalised: no drift"],
    ["check equivalent", "alter table users drop constraint users_age_check, add constraint users_age_check check (0 <= age)", "semantic equal, textual drift"],
    ["enum value added", "alter type order_status add value 'refunded'", "enum change"],
    ["column comment", "comment on column users.email is 'login'", "NOT covered"],
    ["row level security", "alter table users enable row level security", "NOT covered"],
    ["policy", "alter table users enable row level security; create policy own on users using (true)", "NOT covered"],
  ];
  for (const [label, change, note] of cases) {
    const live = await migrated("drift_live");
    if (change) await live.unsafe(change);
    const { snap: expected, cost } = await expectedFromHistory(live, "drift_shadow");
    const t1 = performance.now();
    const actual = await pgSnapshot(live);
    const liveCost = ms(t1);
    const d = diff(expected, actual);
    out(`\n  [${label}] (${note})  drift=${!isClean(d)}  shadow build+snapshot ${cost}, live snapshot ${liveCost}`);
    if (change) out(`    change: ${change}`);
    out(show(d));
    await live.close();
  }

  // Cost at scale: synthetic history of N migrations.
  out("\n  cost at scale (synthetic history, each migration = table + 6 columns + FK + index):");
  for (const n of [50, 200]) {
    const synth: string[] = [];
    for (let i = 0; i < n; i++)
      synth.push(`create table t${i} (id bigint generated always as identity primary key, a text not null, b int,
        c timestamptz default now(), d boolean not null default false, ref bigint ${i ? `references t${i - 1} (id)` : ""});
        create index t${i}_ref_idx on t${i} (ref);`);
    let t0 = performance.now();
    const shadow = await freshDb("scale_shadow");
    for (const s of synth) await shadow.unsafe(s);
    const replay = ms(t0);
    t0 = performance.now();
    const snap = await pgSnapshot(shadow);
    const snapCost = ms(t0);
    await shadow.close();
    t0 = performance.now();
    const clone = await freshDb("scale_clone", "scale_shadow");
    const cloneCost = ms(t0);
    await clone.close();
    t0 = performance.now();
    const clone2 = await freshDb("scale_clone2", "scale_shadow", "file_copy");
    const copyCost = ms(t0);
    await clone2.close();
    out(`    N=${n}: create db + replay ${replay}; snapshot ${snapCost} (${snap.size} facts); clone via TEMPLATE wal_log ${cloneCost}, file_copy ${copyCost}`);
  }
}

// ---------------------------------------------------------------- 2. handwritten replay
type Declaration = {
  added: Record<string, string>;      // key -> expected definition
  removed: string[];
  changed: Record<string, string>;
  renames?: [string, string, string][]; // [table, from column, to column]: values must survive
};

async function replayCheck(label: string, sqlText: string, decl: Declaration) {
  const t0 = performance.now();
  const baseline = await freshDb("replay_baseline");
  for (const m of history) await baseline.unsafe(m.sql);
  const before = await pgSnapshot(baseline);
  await baseline.close();
  const disposable = await freshDb("replay_disposable", "replay_baseline"); // clone the baseline
  // Seed probe rows only for declared renames; arbitrary data generation is out of reach.
  await disposable.unsafe(`insert into users (email, nickname, age) values ('ada@x.test', 'Ada', 36), ('bob@x.test', 'Bob', 41)`);
  const replayErr = await errOf(disposable.begin((tx) => tx.unsafe(sqlText)));
  const after = await pgSnapshot(disposable);
  const d = diff(before, after);
  const problems: string[] = [];
  if (replayErr !== "(no error)") problems.push(`replay failed: ${replayErr}`);
  const declaredKeys = new Set([...Object.keys(decl.added), ...decl.removed, ...Object.keys(decl.changed)]);
  for (const k of d.onlyLive) if (!(k in decl.added)) problems.push(`undeclared addition: ${k}`);
  for (const k of d.onlyExpected) if (!decl.removed.includes(k)) problems.push(`undeclared removal: ${k}`);
  for (const [k] of d.changed) if (!(k in decl.changed)) problems.push(`undeclared change: ${k}`);
  for (const [k, v] of Object.entries(decl.added)) if (after.get(k) !== v) problems.push(`declared addition differs: ${k} expected "${v}" got "${after.get(k)}"`);
  for (const [k, v] of Object.entries(decl.changed)) if (after.get(k) !== v) problems.push(`declared change differs: ${k} expected "${v}" got "${after.get(k)}"`);
  for (const k of decl.removed) if (after.has(k)) problems.push(`declared removal still present: ${k}`);
  for (const [t, from, to] of decl.renames ?? []) {
    const rows = (await disposable.unsafe(`select ${to} v from ${t} order by id`).catch(() => [])) as any[];
    const vals = rows.map((r) => r.v);
    if (vals.join() !== "Ada,Bob") problems.push(`rename probe ${t}.${from}->${to}: values ${JSON.stringify(vals)} (expected ["Ada","Bob"])`);
  }
  out(`\n  [${label}] ${problems.length ? "BLOCKED" : "PASS"}  (${ms(t0)} incl. baseline replay + clone)`);
  out(`    sql: ${sqlText.replace(/\s+/g, " ").trim()}`);
  for (const p of problems) out(`    ! ${p}`);
  await disposable.close();
  void declaredKeys;
}

async function replayExperiment() {
  title("PG 2. Handwritten SQL replayed on a disposable database vs declared target");
  const renameDecl: Declaration = {
    added: { "column users.display_name": "text null" }, removed: ["column users.nickname"], changed: {},
    renames: [["users", "nickname", "display_name"]],
  };
  await replayCheck("rename, declared as rename", `alter table users rename column nickname to display_name`, renameDecl);
  await replayCheck("drop + add, declared as rename", `alter table users drop column nickname; alter table users add column display_name text`, renameDecl);
  await replayCheck("drop + add, declared as drop + add (no rename claim)",
    `alter table users drop column nickname; alter table users add column display_name text`, { ...renameDecl, renames: [] });
  await replayCheck("rename + undeclared index drop", `alter table users rename column nickname to display_name; drop index orders_user_idx`, renameDecl);
  await replayCheck("declared type wrong", `alter table users rename column nickname to display_name; alter table users alter column display_name type varchar(80)`, renameDecl);

  // Replay passes on an empty disposable DB, but production data makes it fail.
  const lowerDecl: Declaration = {
    added: { "index users_email_lower_key": "CREATE UNIQUE INDEX users_email_lower_key ON public.users USING btree (lower(email))" },
    removed: [], changed: {},
  };
  const lowerSql = `create unique index users_email_lower_key on users (lower(email))`;
  await replayCheck("unique lower(email) on seeded disposable", lowerSql, lowerDecl);
  const live = await migrated("replay_live");
  await live.unsafe(`insert into users (email, age) values ('Ada@x.test', 36), ('ada@x.test', 36)`);
  const m: Migration = { id: "004_email_lower", sql: lowerSql };
  const e = await errOf(applyTx(live, m));
  const hist = (await live.unsafe(`select id, status from ${HISTORY} order by id`)) as any[];
  out(`    then on live with case-duplicate emails: ${e}`);
  out(`    history after failed attempt: ${hist.map((r) => `${r.id}=${r.status}`).join(", ")}  (004 absent: rolled back)`);
  await live.close();
}

// ---------------------------------------------------------------- 3. non-transactional
type Step = string;
const m004: { id: string; steps: Step[] } = {
  id: "004_indexes_concurrently",
  steps: [
    `create index concurrently users_nickname_idx on users (nickname)`,
    `create unique index concurrently users_email_lower_key on users (lower(email))`,
    `create index concurrently orders_status_idx on orders (status)`,
  ],
};

// Expected snapshot at each step boundary 0..n, from a disposable DB.
async function boundaries(): Promise<Snapshot[]> {
  const shadow = await freshDb("nt_shadow");
  for (const m of history) await shadow.unsafe(m.sql);
  const snaps = [await pgSnapshot(shadow)];
  for (const s of m004.steps) { await shadow.unsafe(s); snaps.push(await pgSnapshot(shadow)); }
  await shadow.close();
  return snaps;
}

async function runSteps(db: SQL, from: number) {
  const conn = await db.reserve(); // autocommit session: each step and each history update commits alone
  try {
    await conn.unsafe(`insert into ${HISTORY} (id, checksum, status) values ($1, $2, 'running')
      on conflict (id) do update set status = 'running', failed_step = null, error = null, updated_at = now()`,
      [m004.id, Bun.hash(m004.steps.join("\n")).toString(16)]);
    for (let i = from; i < m004.steps.length; i++) {
      try { await conn.unsafe(m004.steps[i]); }
      catch (e: any) {
        await conn.unsafe(`update ${HISTORY} set status = 'failed', failed_step = $2, error = $3, updated_at = now() where id = $1`,
          [m004.id, i + 1, e.message]);
        return `step ${i + 1} failed: ${e.message}`;
      }
      await conn.unsafe(`update ${HISTORY} set completed_steps = $2, updated_at = now() where id = $1`, [m004.id, i + 1]);
    }
    await conn.unsafe(`update ${HISTORY} set status = 'applied' where id = $1`, [m004.id]);
    return "applied";
  } finally { conn.release(); }
}

async function gate(db: SQL): Promise<string | null> {
  const bad = (await db.unsafe(`select id, status, completed_steps, failed_step, error from ${HISTORY} where status <> 'applied'`)) as any[];
  return bad.length ? bad.map((r) => `${r.id} status=${r.status} completed=${r.completed_steps} failed_step=${r.failed_step}`).join("; ") : null;
}

// Resume: find which boundary the live schema matches; only then continue, then verify the target.
async function resume(db: SQL, snaps: Snapshot[]): Promise<string> {
  const live = await pgSnapshot(db);
  const k = snaps.findIndex((s) => isClean(diff(s, live)));
  if (k < 0) {
    const closest = snaps.map((s, i) => [i, diff(s, live)] as const)
      .sort((a, b) => count(a[1]) - count(b[1]))[0];
    return `REFUSED: live matches no step boundary. Closest is after step ${closest[0]}:\n${show(closest[1], "      ")}`;
  }
  const row = ((await db.unsafe(`select completed_steps from ${HISTORY} where id = $1`, [m004.id])) as any[])[0];
  const note = row.completed_steps !== k ? ` (history said ${row.completed_steps}; catalog says ${k})` : "";
  const r = await runSteps(db, k);
  if (r !== "applied") return `resumed at step ${k + 1}${note}: ${r}`;
  const final = diff(snaps[snaps.length - 1], await pgSnapshot(db));
  return `resumed at step ${k + 1}${note}: ${r}; target verification: ${isClean(final) ? "matches" : "MISMATCH\n" + show(final)}`;
}
const count = (d: ReturnType<typeof diff>) => d.onlyExpected.length + d.onlyLive.length + d.changed.length;

async function nonTxExperiment() {
  title("PG 3. Non-transactional migration: partial failure, recording, repair");
  const db = await migrated("nt_live");
  await ensureHistory(db);
  await db.unsafe(`insert into users (email, nickname, age) values ('Ada@x.test', 'Ada', 36), ('ada@x.test', 'ada', 36), ('bob@x.test', 'Bob', 41)`);

  out(`  a) whole file as one simple-protocol string: ${await errOf(db.unsafe(m004.steps.join(";\n")))}`);
  out(`  b) inside a transaction: ${await errOf(db.begin((tx) => tx.unsafe(m004.steps[0])))}`);
  const doBlock = `do $$ begin perform 1; raise notice 'x'; end $$; create index concurrently x_idx on users (age)`;
  const naive = doBlock.split(";").map((s) => s.trim()).filter(Boolean);
  out(`  c) naive ';' split of a DO block gives ${naive.length} pieces; first piece runs as: ${await errOf(db.unsafe(naive[0]))}`);
  out(`     -> the prototype uses one statement per declared step instead of splitting SQL text`);

  const t0 = performance.now();
  const snaps = await boundaries();
  out(`  boundary snapshots for ${m004.steps.length} steps: ${ms(t0)}`);

  out(`\n  d) run steps: ${await runSteps(db, 0)}`);
  out(`     gate for next migration: ${await gate(db)}`);
  out(`     live vs boundary after step 1:`);
  out(show(diff(snaps[1], await pgSnapshot(db)), "       "));

  out(`\n  e) bad repair: replace the invalid index with a non-unique one, then resume`);
  await db.unsafe(`drop index concurrently users_email_lower_key`);
  await db.unsafe(`create index concurrently users_email_lower_key on users (lower(email))`);
  out(`     ${await resume(db, snaps)}`);

  out(`\n  f) good repair: fix duplicate data, drop the invalid leftover, then resume`);
  await db.unsafe(`drop index concurrently users_email_lower_key`);
  await db.unsafe(`update users set email = 'ada+2@x.test' where email = 'ada@x.test'`);
  out(`     ${await resume(db, snaps)}`);
  out(`     gate for next migration: ${(await gate(db)) ?? "open"}`);

  out(`\n  g) crash after step 1 executed but before its history update`);
  const c = await migrated("nt_crash");
  await ensureHistory(c);
  await c.unsafe(`insert into ${HISTORY} (id, checksum, status) values ($1, 'x', 'running')`, [m004.id]);
  await c.unsafe(m004.steps[0]);
  out(`     naive retry of step 1: ${await errOf(c.unsafe(m004.steps[0]))}`);
  out(`     ${await resume(c, snaps)}`);

  out(`\n  h) applier dies during step 2 (build cancelled while waiting on a concurrent writer)`);
  const h = await migrated("nt_cancel");
  await ensureHistory(h);
  await h.unsafe(`insert into users (email) values ('a@x.test'), ('b@x.test')`);
  await h.unsafe(m004.steps[0]);
  await h.unsafe(`insert into ${HISTORY} (id, checksum, status, completed_steps) values ($1, 'x', 'running', 1)`, [m004.id]);
  const writer = await h.reserve();
  await writer.unsafe(`begin`);
  await writer.unsafe(`update users set age = age`);
  const victim = new SQL({ url: urlFor("nt_cancel"), max: 1 });
  const build = errOf(victim.unsafe(m004.steps[1]));
  for (let i = 0; i < 100; i++) {
    const w = (await h.unsafe(`select pid from pg_stat_activity where query like 'create unique index concurrently%' and wait_event_type = 'Lock'`)) as any[];
    if (w.length) { await h.unsafe(`select pg_cancel_backend($1)`, [w[0].pid]); break; }
    await Bun.sleep(20);
  }
  out(`     build: ${await build}`);
  await writer.unsafe(`rollback`);
  writer.release();
  await victim.close();
  out(`     live vs boundary after step 1:`);
  out(show(diff(snaps[1], await pgSnapshot(h)), "       "));
  out(`     ${await resume(h, snaps)}`);
  await h.unsafe(`drop index concurrently users_email_lower_key`);
  out(`     after dropping the leftover: ${await resume(h, snaps)}`);
}

try {
  await driftExperiment();
  await replayExperiment();
  await nonTxExperiment();
} finally {
  for (const d of open) await d.close().catch(() => {});
  await admin.close();
}
