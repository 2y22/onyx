# Shadow Database replay instead of committed schema snapshots

Onyx gets the "before" state for generation, drift detection, adoption and verification by replaying applied migrations on a **Shadow Database**. It never reads that state from committed snapshot files, as Drizzle and Prisma do. A snapshot can disagree with the SQL it claims to summarise; replay can't. The cost is about 50–270 ms per PostgreSQL run, plus a role with `CREATEDB` or a provisioned shadow database, and generation can't run without a database. Template cloning was measured and did not reliably beat replay.
