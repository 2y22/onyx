// PROTOTYPE — throwaway. Catalog snapshots and diffs for issue #160.
// A snapshot is a flat map of "kind name" -> canonical definition. Drift is any key
// that differs. "Exact" only means exact over the kinds listed here.
import type { SQL } from "bun";
import type { Database } from "bun:sqlite";

export type Snapshot = Map<string, string>;
export const HISTORY = "onyx_migrations";

export const PG_COVERAGE = [
  "table", "column", "constraint", "index (+ validity)", "view", "trigger", "function", "enum", "sequence",
];

export async function pgSnapshot(sql: SQL): Promise<Snapshot> {
  const s: Snapshot = new Map();
  const q = (text: string) => sql.unsafe(text) as Promise<any[]>;
  for (const r of await q(`select c.relname t, c.relkind k, c.relpersistence p from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and c.relname <> '${HISTORY}'`))
    s.set(`table ${r.t}`, `kind=${r.k} persistence=${r.p}`);
  for (const r of await q(`select c.relname t, a.attname col, format_type(a.atttypid, a.atttypmod) ty, a.attnotnull nn,
        pg_get_expr(d.adbin, d.adrelid) def, a.attidentity ident, a.attgenerated gen
      from pg_attribute a join pg_class c on c.oid = a.attrelid
      left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and a.attnum > 0
        and not a.attisdropped and c.relname <> '${HISTORY}'`))
    s.set(`column ${r.t}.${r.col}`,
      [r.ty, r.nn ? "not null" : "null", r.def ? `default ${r.def}` : "", r.ident ? `identity ${r.ident}` : "", r.gen ? "generated" : ""]
        .filter(Boolean).join(" "));
  for (const r of await q(`select conrelid::regclass::text t, conname n, pg_get_constraintdef(oid) d from pg_constraint
      where connamespace = 'public'::regnamespace and conrelid <> 0 and conrelid::regclass::text <> '${HISTORY}'`))
    s.set(`constraint ${r.t}.${r.n}`, r.d);
  for (const r of await q(`select ic.relname n, pg_get_indexdef(i.indexrelid) d, i.indisvalid v from pg_index i
      join pg_class ic on ic.oid = i.indexrelid join pg_class tc on tc.oid = i.indrelid
      where ic.relnamespace = 'public'::regnamespace and tc.relname <> '${HISTORY}'`))
    s.set(`index ${r.n}`, r.d + (r.v ? "" : "  [INVALID]"));
  for (const r of await q(`select viewname n, definition d from pg_views where schemaname = 'public'`))
    s.set(`view ${r.n}`, r.d.replace(/\s+/g, " ").trim());
  for (const r of await q(`select tgname n, tgrelid::regclass::text t, pg_get_triggerdef(oid) d from pg_trigger
      where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace)`))
    s.set(`trigger ${r.t}.${r.n}`, r.d);
  for (const r of await q(`select p.proname n, pg_get_function_identity_arguments(p.oid) a, md5(pg_get_functiondef(p.oid)) h
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f','p')`))
    s.set(`function ${r.n}(${r.a})`, `md5 ${r.h}`);
  for (const r of await q(`select t.typname n, string_agg(e.enumlabel, ',' order by e.enumsortorder) l
      from pg_type t join pg_enum e on e.enumtypid = t.oid where t.typnamespace = 'public'::regnamespace group by 1`))
    s.set(`enum ${r.n}`, r.l);
  for (const r of await q(`select sequencename n, data_type, increment_by, min_value, max_value, cycle from pg_sequences
      where schemaname = 'public'`))
    s.set(`sequence ${r.n}`, `${r.data_type} inc=${r.increment_by} min=${r.min_value} max=${r.max_value} cycle=${r.cycle}`);
  return s;
}

// SQLite keeps CREATE text verbatim (rewritten only by ALTER). Compare it as a token
// stream: drop whitespace and comments, lower-case bare words, unquote identifiers.
export function sqliteTokens(sql: string | null): string {
  if (!sql) return "";
  const re = /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|`[^`]*`|\[[^\]]*\]|[A-Za-z_][A-Za-z0-9_$]*|\d+(?:\.\d+)?|\S/g;
  const out: string[] = [];
  for (const m of sql.matchAll(re)) {
    const t = m[0];
    if (/^\s/.test(t) || t.startsWith("--") || t.startsWith("/*")) continue;
    if (t.startsWith('"') || t.startsWith("`") || t.startsWith("[")) out.push(t.slice(1, -1).toLowerCase());
    else if (t.startsWith("'")) out.push(t);
    else out.push(t.toLowerCase());
  }
  return out.join(" ");
}

export const SQLITE_COVERAGE = [
  "table/index/trigger/view CREATE text (token-normalised)", "column (table_xinfo)", "index meta (index_list/index_xinfo)",
  "foreign key (foreign_key_list)", "sqlite_sequence high-water mark",
];

export function sqliteSnapshot(db: Database): Snapshot {
  const s: Snapshot = new Map();
  const rows = db.query(`select type, name, tbl_name, sql from sqlite_schema
      where name not like 'sqlite_%' and tbl_name <> '${HISTORY}'`).all() as any[];
  for (const r of rows) {
    if (r.sql) s.set(`${r.type} ${r.name}`, sqliteTokens(r.sql));
    if (r.type !== "table") continue;
    const t = r.name;
    for (const c of db.query(`select * from pragma_table_xinfo(?)`).all(t) as any[])
      s.set(`column ${t}.${c.name}`, `${c.type} ${c.notnull ? "not null" : "null"} default=${c.dflt_value} pk=${c.pk} hidden=${c.hidden}`);
    for (const i of db.query(`select * from pragma_index_list(?)`).all(t) as any[]) {
      const cols = (db.query(`select name from pragma_index_info(?)`).all(i.name) as any[]).map((x) => x.name ?? "<expr>").join(",");
      // Autoindex names (sqlite_autoindex_t_N) are positional, so key them by columns instead.
      const key = i.name.startsWith("sqlite_autoindex_") ? `index-meta ${t}(${cols}) [auto]` : `index-meta ${i.name}`;
      s.set(key, `on ${t}(${cols}) unique=${i.unique} origin=${i.origin} partial=${i.partial}`);
    }
    for (const f of db.query(`select * from pragma_foreign_key_list(?)`).all(t) as any[])
      s.set(`fk ${t}.${f.from}`, `-> ${f.table}(${f.to}) on_update=${f.on_update} on_delete=${f.on_delete}`);
  }
  const hasSeq = db.query(`select 1 from sqlite_schema where name = 'sqlite_sequence'`).get();
  if (hasSeq) for (const r of db.query(`select name, seq from sqlite_sequence`).all() as any[])
    if (r.seq) s.set(`sequence ${r.name}`, `high-water ${r.seq}`); // absent == 0
  return s;
}

export type Diff = { onlyExpected: string[]; onlyLive: string[]; changed: [string, string, string][]; liveValues?: Snapshot };

export function diff(expected: Snapshot, live: Snapshot, ignore: (k: string) => boolean = () => false): Diff {
  const d: Diff = { onlyExpected: [], onlyLive: [], changed: [], liveValues: live };
  for (const [k, v] of expected) {
    if (ignore(k)) continue;
    if (!live.has(k)) d.onlyExpected.push(k);
    else if (live.get(k) !== v) d.changed.push([k, v, live.get(k)!]);
  }
  for (const k of live.keys()) if (!ignore(k) && !expected.has(k)) d.onlyLive.push(k);
  return d;
}

export const isClean = (d: Diff) => !d.onlyExpected.length && !d.onlyLive.length && !d.changed.length;

export function show(d: Diff, indent = "    "): string {
  if (isClean(d)) return `${indent}no differences`;
  const lines: string[] = [];
  for (const k of d.onlyExpected) lines.push(`${indent}- missing in live: ${k}`);
  for (const k of d.onlyLive) lines.push(`${indent}+ extra in live:   ${k}${d.liveValues?.get(k) ? `\n${indent}    live:     ${d.liveValues.get(k)}` : ""}`);
  for (const [k, e, l] of d.changed) lines.push(`${indent}~ ${k}\n${indent}    expected: ${e}\n${indent}    live:     ${l}`);
  return lines.join("\n");
}

export const ms = (t0: number) => `${(performance.now() - t0).toFixed(1)} ms`;
