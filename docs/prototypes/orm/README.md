# Throwaway ORM comparison

Open [the walkthrough](prototype.html) locally to compare proposed APIs. Its state is simulated. The named work and Scoped sessions follow [How should services and repositories use the Onyx transaction API?](https://github.com/2y22/onyx/issues/56#issuecomment-7709936452). Standalone code assembles the same Repository graph by hand. Onyx could reject mismatched manager Bindings at build time for any adapter. That check needs no custom ORM.

Run `bash run.sh` here with Linux, Bash, Bun 1.4.4 and PostgreSQL 17.12 tools on PATH as a non-root user. It installs locked dependencies, runs the small generator and creates a temporary authenticated loopback cluster. Two intentional projection errors precede the database output. The prototype reads constructor parameter names and literal type syntax for one registered class and checks hand-supplied projection descriptions. It does not inspect a live schema or infer database constraints. The generated constructor assumes the projected row exists. A real optional lookup must handle missing rows.

The real Bun SQL path checks concurrent signups after synchronized availability reads, unrelated constraint propagation, nullable filters, explicit writes, rollback after reservation and after outbox insertion, and concurrent attempts on the final unit. It uses a driver callback inside the transaction adapter. It does not implement Onyx, joined rollback-only handling or recovery. Other providers run the read comparison only.

## Warm point reads

[Recorded run](results.txt) lists round, path, reads/s, p50 and p99 in microseconds. One outstanding lookup at a time, same local PostgreSQL table, same 1,000 keys and three fields, nullable nicknames, one User per row, no HTTP. Each path checks 100 full results before six rounds in rotating order with ID checksums. Medians and ranges in reads/s follow.

| Path | Median | Min–max |
|---|---:|---:|
| Bun tagged SQL | 37,730 | 37,221–40,810 |
| Bun fixed SQL + manual constructor | 38,665 | 36,626–41,237 |
| Bun same SQL + generated constructor | 38,256 | 37,036–40,074 |
| Drizzle prepared + manual constructor | 33,474 | 29,430–37,605 |
| pg query + manual constructor | 19,672 | 16,518–20,542 |
| MikroORM findOneOrFail, identity map disabled | 7,092 | 4,535–7,331 |

Only the two fixed SQL paths isolate the constructor comparison closely. Their ranges overlap. Driver, preparation, pooling and entity management differ elsewhere. Drizzle already reuses a built query, MikroORM already supports generated hydration, and Prisma TypedSQL is a separate generation control not run here. See [the prior comparison](https://github.com/2y22/onyx/blob/d197900f18805ef6a9a1e82bf2cd3824d21a6627/docs/research/onyx-orm-comparison.md). No cold start, memory, build overhead, writes across providers or HTTP performance claim follows.

## Decision for discussion

Prefer explicit registration, table and key, with inference limited to unambiguous constructor fields. Require overrides for conversions, different column names and ambiguous types. Reject an incomplete full projection at its source, allow partial reads into distinct projection types. Reuse the same typed builder for static and dynamic expressions. Only lower known shapes to parameterized SQL. Keep raw SQL on the same session with explicit result decoding. Keep explicit writes. The measured case supports no speed premium for building a compiler. Evaluate generation for diagnostics and avoided manual mapping first.
