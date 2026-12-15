# Throwaway migration feasibility prototype

PROTOTYPE, not production code. It answers [Can Onyx detect live schema drift and replay migrations on real PostgreSQL and SQLite databases?](https://github.com/2y22/onyx/issues/160). Everything runs against real databases through Bun's built-in clients: `Bun.SQL` for PostgreSQL and `bun:sqlite`. Nothing is simulated.

Run `bash run.sh` here, as a non-root user, with Linux, Bash, Bun 1.4.4 and PostgreSQL 17.12 tools on your PATH. It has no dependencies. It creates a temporary authenticated loopback cluster and `PROTOTYPE-wipe-me-*.sqlite` files in a temporary directory, then deletes both. SQLite is 3.53.4, the version bundled with Bun. [Recorded run](results.txt).

- `schema.ts` builds catalog snapshots as flat `kind name → canonical definition` maps and diffs them.
- `pg.ts` covers drift, replay of handwritten SQL against its declared changes, and non-transactional steps with failure, crash and repair.
- `sqlite.ts` covers drift, replay and table rebuilds.

## What held up

**Exact drift detection works, but "exact" only covers the object kinds listed.** The expected state comes from replaying the recorded history on an empty disposable database, then snapshotting its catalog.

- On PostgreSQL, `pg_get_constraintdef`, `pg_get_indexdef` and `format_type` canonicalise formatting. `CHECK(age>=0)` and `check (age >= 0)` compare equal. `check (0 <= age)` is reported as drift: the comparison is textual, not semantic. Index validity (`indisvalid`) must be part of the snapshot, or a failed concurrent build passes as applied.
- Kinds the snapshot did not include went undetected: row-level security, policies and comments. Grants are in the same position. The specification has to list covered kinds and report the rest as not covered.
- On SQLite, only the stored `CREATE` text holds CHECK expressions and table-constraint names. That text is verbatim, and SQLite rewrites it on `ALTER` and rename (`CREATE TABLE "users"`). Comparing token streams (no whitespace or comments, case-folded, identifiers unquoted) removed every false positive seen here and still caught a renamed table constraint.
- `sqlite_sequence` is state the migration owns: a missing row and 0 mean the same thing. An AUTOINCREMENT high-water mark ahead of the shadow's is expected in production, so it is not drift.

**A table-level SQLite `CONSTRAINT users_email_key UNIQUE (email)` keeps its name only in the table text.** The catalog shows `sqlite_autoindex_users_1`. The violation message says `UNIQUE constraint failed: users.email` even for a named `CREATE UNIQUE INDEX`. CHECK violations do carry the name. The SQLite Dialect must translate a unique violation by mapping its column list back to the declared constraint. That mapping is ambiguous when two unique indexes, partial ones included, cover the same columns. The Constraint Violation rules from [Which databases and query features should the Onyx ORM support?](https://github.com/2y22/onyx/issues/141) need that rule written down.

**Replaying handwritten SQL against its declared changes works.** A disposable database is cloned from the replayed baseline, the SQL runs, and the snapshot delta is compared key by key and value by value with the declaration.

- An undeclared `drop index` and a declared type that turned out as `varchar(80)` were both blocked.
- Schema equality alone accepted `drop + add` declared as drop plus add, which matches [How should developers review and apply ORM migrations?](https://github.com/2y22/onyx/issues/62).
- One extension pays off. When the declaration claims a **rename**, seeding two probe rows before replay catches `drop + add`, because the values come back `null`. Probes need no general data generator, only the columns the declaration claims are preserved.
- Replay can't prove that production data succeeds. `create unique index … (lower(email))` passed replay and then failed on live case-duplicate emails with `23505`. That transactional failure rolled back cleanly, and history was unchanged.

**Recording and repairing non-transactional work works if steps are explicit and repair is judged by the catalog.**

- `CREATE INDEX CONCURRENTLY` fails with `25001` inside a transaction, and also as part of a multi-statement simple-protocol string, because that runs as an implicit transaction. Each step must run as its own statement on a reserved autocommit connection.
- Naive `;` splitting breaks a `DO $$ … $$` block. The prototype uses declared steps instead of a SQL lexer.
- History is recorded per step (`running` → `completed_steps` → `failed`, with step and error). A failed or `running` entry blocks the next migration.
- **Resume never trusts history alone.** It compares the live catalog with the expected snapshot at every step boundary, taken from the disposable database. It continues only from the boundary that matches exactly. That handled the cases below.
  - A failed unique build left an `[INVALID]` index. Resume refused, then continued after the leftover was dropped and the data fixed.
  - A "repair" with a non-unique index of the same name was refused, with the diff.
  - A crash after step 1 but before its history update: history said 0 and the catalog said 1. Resume continued at step 2, where a naive retry hits `42P07 already exists`.
  - A build cancelled while waiting on a concurrent writer left an invalid index. Resume was refused until the leftover was dropped.
- Limit: steps with no catalog effect, such as backfills or `ANALYZE`, produce identical boundaries. Those steps need to be idempotent, or need an operator decision.

**SQLite table rebuilds preserve data and constraint names only with the full procedure.** It follows [sqlite.org/lang_altertable.html#otheralter](https://sqlite.org/lang_altertable.html#otheralter), with one extra step: copying the sequence.

| Variant (100k users, 200k orders, `ON DELETE CASCADE`) | Result |
|---|---|
| Naive, in one transaction, view present | `error in view big_spenders: no such table: main.users`. The rename fails, everything rolls back and nothing is lost. |
| Naive, view dropped, `foreign_keys = on` | Commits **with no error and 0 orders left**. The implicit `DELETE` from `DROP TABLE` cascades. |
| Naive, view dropped, `foreign_keys = off` | Data is kept, but the trigger and view are silently lost. `sqlite_sequence` falls from 100000 to 99995, so the next insert **reuses deleted id 99996**. |
| Full procedure | Row checksums are identical. The CHECK name, unique constraint, trigger, view and next id 100001 are kept. `foreign_key_check` is clean and the catalog matches the shadow target exactly. |
| Full procedure, data violating the new CHECK | The whole rebuild rolls back, state is unchanged and `foreign_keys` is restored. |

The full procedure is:

1. Set `foreign_keys = off` outside the transaction, because the pragma does nothing inside one.
2. `begin immediate`.
3. Capture the table's indexes and triggers, and all views. Drop the views.
4. Create `users_new`, copy the rows, read `sqlite_sequence`, drop the old table and rename `users_new`.
5. Restore the sequence with `max`.
6. Recreate the captured indexes, triggers and views.
7. Run `foreign_key_check`.
8. Commit, then restore the pragma in `finally`.

## What it costs (single run, laptop, loopback)

| Operation | PostgreSQL | SQLite |
|---|---|---|
| Live catalog snapshot, 3-table app | 4–6 ms | <1 ms |
| Snapshot, 200 tables (≈2,400 facts) | 18 ms | 5.5 ms |
| Shadow: create database + replay 3 migrations | 44 ms fresh; ≈260 ms when an old shadow is dropped first | 1–2 ms in `:memory:` |
| Replay 200 synthetic migrations | 340 ms | 8 ms |
| Clone a baseline via `TEMPLATE` | 50–800 ms, very noisy (`wal_log` vs `file_copy` ranks flip by size) | `serialize`/`deserialize`, about 1 ms |
| Boundary snapshots for a 3-step migration | 55 ms | n/a |
| Full table rebuild | n/a | 11 ms / 146 ms / 506 ms for 10k / 100k / 500k users. The file grows about 50% (old pages on the freelist until `VACUUM`), and the write lock is held throughout. |

Shadow replay on PostgreSQL needs `CREATEDB` (or a provisioned shadow database) and is dominated by `CREATE`/`DROP DATABASE`, not by the replay itself. Cloning a template did not reliably beat replaying 200 migrations. Template cloning also needs exclusive access to its source. Nothing here measured lock impact on a live production workload.

## Not covered

- Concurrent appliers and locking.
- Grants, policies, comments, extensions, partitions, collations and generated-column expressions on SQLite.
- MongoDB.
- Large-table `CREATE INDEX CONCURRENTLY` timing.
- Any history format beyond what the experiments needed.

These belong to [How should Onyx's migration engine generate, apply and recover migrations for PostgreSQL and SQLite?](https://github.com/2y22/onyx/issues/161).
