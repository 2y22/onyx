# MongoDB validators and unique indexes: inspection and change

Research for [How can Onyx inspect and change MongoDB validators and unique indexes safely?](https://github.com/2y22/onyx/issues/173), feeding [How should Onyx manage MongoDB collections and the unique indexes behind duplicate-key translation?](https://github.com/2y22/onyx/issues/175).

Sources are the MongoDB Manual (current version 9.0, GA 2026-09-28, patch 9.0.9 on 2026-12-08), MongoDB server source on `master`, MongoDB JIRA, the Node.js driver source and the Bun docs. Gathered 2026-12-15. Each claim names its source and the version it applies to.

## Summary

- **Read-only introspection is two commands.** `listCollections` returns each collection's creation options, including the validator, and `listIndexes` returns every index spec, including those still being built. The built-in `read` role grants both actions. Neither command takes collection locks as of MongoDB 5.0.
- **Neither command reliably says whether an index is still building.** That status is only exposed through `listIndexes` flags the server marks unstable, or through `$indexStats` (which needs `clusterMonitor`) and `currentOp`.
- **Validator changes are cheap and not retroactive.** `collMod` replaces the validator. Existing documents are not checked except under the new 9.0 `constraint` level, which scans the whole collection and fails if any document is invalid. Changing a validator needs `collMod`, which `dbAdmin` grants and `readWrite` does not.
- **Building a unique index over duplicates fails, and only at the end of the build.** The server checks constraint violations when the build finishes, then aborts it on every member of the replica set. On a sharded cluster it can succeed on some shards and fail on others, which leaves the index inconsistent. Since 6.0, `collMod` can turn an existing index into a unique one in three steps: `prepareUnique`, a `dryRun`, then `unique: true`. On a sharded cluster this conversion is all-or-nothing.
- **A duplicate-key error identifies the index only by name in `errmsg`.** The error has code 11000. Its structured fields, `keyPattern` and `keyValue` (since 4.2), carry the key pattern but not the index name. Two indexes can share a key pattern, so the pattern alone doesn't always identify the index.
- **Bun has no built-in MongoDB client.** Onyx would use the official `mongodb` Node.js driver, which copies every server error field onto `MongoServerError`.

## 1. Catalog introspection

### `listCollections`

Source: [listCollections](https://www.mongodb.com/docs/manual/reference/command/listCollections/) (9.0 manual).

- Fields: `filter`, `nameOnly`, `authorizedCollections` and `comment`. Each result has `name`, `type` (`collection`, `view` or `timeseries`), `options`, `info.readOnly`, `info.uuid` and `idIndex`.
- `options` "correspond to the options available in `db.createCollection()`". That is where `validator`, `validationLevel` and `validationAction` appear. The validator comes back exactly as stored, `$jsonSchema` or query-operator form ([View existing validation rules](https://www.mongodb.com/docs/manual/core/schema-validation/view-existing-validation-rules/)).
- `info.uuid`: "Once established, the collection UUID does not change… remains the same across replica set members and shards". A check can use it to detect a collection that was dropped and recreated.
- `filter` can select one collection by name, for example `{ name: "orders" }`. With `nameOnly: true` it can filter only on `name` and `type`.
- **Privilege:** the `listCollections` action on the database, which the `read` role grants. Without that action, a user can run only `{ nameOnly: true, authorizedCollections: true }`, which returns names and types but no options. So a check credential without `listCollections` cannot see validators.
- **Locks:** "Starting in MongoDB 5.0, `listCollections` doesn't take an intent shared lock on a collection or database… isn't blocked by operations holding an exclusive write lock." Before 5.0 it took intent-shared locks on every collection.
- Runs only on members in `PRIMARY` or `SECONDARY` state.

### `listIndexes`

Sources: [listIndexes](https://www.mongodb.com/docs/manual/reference/command/listIndexes/) (9.0 manual), [`list_indexes.idl`](https://github.com/mongodb/mongo/blob/master/src/mongo/db/shard_role/ddl/list_indexes.idl) (server master).

- Returns "all indexes… including hidden indexes and indexes that are currently being built". Each entry is the index spec: `v`, `key`, `name`, plus any options that are set, such as `unique`, `partialFilterExpression`, `sparse`, `collation` and `expireAfterSeconds`. `hidden` appears only when it is true.
- **A plain `listIndexes` doesn't say whether an index is ready.** The server accepts `includeBuildUUIDs` and `includeIndexBuildInfo`, which add `buildUUID` or `indexBuildInfo` to in-progress builds. The IDL marks both request flags `stability: unstable`, and the manual doesn't document them, so Onyx shouldn't depend on them, and they can't be used under the Stable API.
- **Privilege:** the `listIndexes` action, which the `read` role grants ([Built-in roles](https://www.mongodb.com/docs/manual/reference/built-in-roles/)).
- Search indexes are not included. They need `$listSearchIndexes`.
- Output can differ between versions, so a spec comparison must normalise it:
  - Since 6.3, 6.0.5 and 5.0.16, `wildcardProjection` is returned in its submitted form, not normalised ([listIndexes](https://www.mongodb.com/docs/manual/reference/command/listIndexes/)).
  - Known issue SERVER-89953, at FCV 9.0: "`listIndexes` reports `collation: { locale: "simple" }` for indexes that use simple collation". The release notes warn that Mongoose `syncIndexes()` then drops and rebuilds unchanged indexes ([9.0 release notes](https://www.mongodb.com/docs/manual/release-notes/9.0/)).

### Index build status

- [`$indexStats`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/indexStats/) returns `spec`, plus `building: true` while a build runs, for each host (and shard). It requires "at least the `clusterMonitor` role", it is not allowed in transactions, and it reports only the node it runs on.
- `currentOp` also shows index builds. Seeing other users' operations needs the `inprog` action on the cluster resource ([Privilege actions](https://www.mongodb.com/docs/manual/reference/privilege-actions/)).
- So a check that has only `read` can see that an index exists, but not whether its build has finished.

### Sharded clusters

- [checkMetadataConsistency](https://www.mongodb.com/docs/manual/reference/command/checkMetadataConsistency/) is new in 7.0, runs only on `mongos`, and checks indexes only when `checkIndexes: true` is set. It needs the `checkMetadataConsistency` action ([Privilege actions](https://www.mongodb.com/docs/manual/reference/privilege-actions/)), which `read` doesn't grant.
- An index is inconsistent when it isn't identical, options included, on every shard that holds chunks. The config server primary checks this periodically and reports `shardedIndexConsistency` in `serverStatus` ([Index builds on populated collections](https://www.mongodb.com/docs/manual/core/index-creation/)).

### Read-only enforcement

MongoDB has no read-only session or transaction mode like PostgreSQL's `BEGIN READ ONLY`. Read-only checking has to come from a credential that has only `read`. (No MongoDB page offers an equivalent; this is an inference from the command set.)

## 2. Validators

Sources: [Schema validation](https://www.mongodb.com/docs/manual/core/schema-validation/), [Specify JSON Schema](https://www.mongodb.com/docs/manual/core/schema-validation/specify-json-schema/), [Validation level](https://www.mongodb.com/docs/manual/core/schema-validation/specify-validation-level/), [Handle invalid documents](https://www.mongodb.com/docs/manual/core/schema-validation/handle-invalid-documents/), [Bypass validation](https://www.mongodb.com/docs/manual/core/schema-validation/bypass-document-validation/), [collMod](https://www.mongodb.com/docs/manual/reference/command/collMod/) (all 9.0 manual).

- **Form:** a `$jsonSchema` validator follows JSON Schema draft 4, with MongoDB extensions such as `bsonType` and some omissions. It can be combined with query operators, including `$expr`. `$near`, `$nearSphere`, `$text` and `$where` are not allowed. Validation can't be set on collections in `admin`, `local` or `config`, or on system collections.
- **`validationLevel`:**
  - `off`.
  - `strict`, the default: rules apply to all inserts and updates.
  - `moderate`: rules apply to inserts and to updates of documents that are already valid.
  - `constraint`, **new in 9.0**: rules apply to all writes, and every document in the collection is guaranteed valid.
- **Not retroactive, except under `constraint`:** "When you upgrade to `strict`… MongoDB does not retroactively check that existing documents… pass the validator. After the upgrade, the collection may contain invalid documents." Moving to `constraint` makes MongoDB scan "all existing documents… and fails the `collMod` operation if any document violates the validator". The manual warns that the scan "can be computationally expensive for large collections".
- **`constraint` restrictions (9.0):**
  - The action must be `error` or `errorAndLog`.
  - The validator can't be changed while the level is `constraint`; you drop to `strict`, change it, then go back up.
  - An existing collection is first prepared with `collMod { prepareConstraintValidationLevel: true }`, which blocks `bypassDocumentValidation` and validator changes. A second `collMod` sets `validationLevel: "constraint"`, and the validator can't change in that same command.
  - Writes that set `bypassDocumentValidation: true` are rejected with code 2 `BadValue`.
- **`validationAction`:**
  - `error`, the default: rejects the write.
  - `warn`: allows the write and logs it (log id 20294, "Document would fail validation").
  - `errorAndLog`, **new in 8.1**: rejects the write and logs it. A collection that uses it blocks downgrade until the action is changed.
- **Rejection error:** code 121 `DocumentValidationFailure` ([Error codes](https://www.mongodb.com/docs/manual/reference/error-codes/)). `errInfo` contains `failingDocumentId` and `details.schemaRulesNotSatisfied`. The manual says this output "is intended for human consumption. It may change… and should not be relied upon in scripts."
- **Changing a validator:** `collMod { validator, validationLevel, validationAction }`. It needs the `collMod` action, which `dbAdmin` grants and `readWrite` does not. `collMod` "obtains a collection lock on the specified collection for the duration of the operation". Apart from the `constraint` scan, it doesn't read documents, so it is quick.
- **Bypass:** `bypassDocumentValidation` works on `insert`, `update`, `findAndModify`, `applyOps`, `mapReduce` and `$out`/`$merge`. It needs the `bypassDocumentValidation` action, which `dbAdmin` and `restore` grant. Below `constraint`, a privileged writer can therefore leave invalid documents behind, so a matching validator doesn't prove the data is valid.
- **Proving existing data is valid** requires either `constraint` (9.0+) or a full scan with `find({ $nor: [ <validator> ] })` ([Query for valid documents](https://www.mongodb.com/docs/manual/core/schema-validation/use-json-schema-query-conditions/)). The scan reads data, which is not a catalog-only check.

## 3. Index builds

Sources: [Index builds on populated collections](https://www.mongodb.com/docs/manual/core/index-creation/), [createIndexes](https://www.mongodb.com/docs/manual/reference/command/createIndexes/), [Unique indexes](https://www.mongodb.com/docs/manual/core/index-unique/), [Rolling builds on replica sets](https://www.mongodb.com/docs/manual/tutorial/build-indexes-on-replica-sets/) (9.0 manual).

### Locking and process

- The build holds an exclusive `X` lock on the collection "briefly at the beginning and end". The rest of the build yields to reads and writes.
- Memory: `maxIndexBuildMemoryUsageMegabytes` defaults to 200 MB per `createIndexes`, then spills to `_tmp`. The limit can't be changed on Atlas.
- Concurrency: `maxNumActiveUserIndexBuilds` defaults to 3. Further builds block until a slot frees up.
- **Privilege:** the `createIndex` action, and `dropIndex` to drop or abort. **`readWrite` grants both**, as does `dbAdmin` ([Built-in roles](https://www.mongodb.com/docs/manual/reference/built-in-roles/)). So the runtime credential can usually create indexes, but it can't run `collMod`.

### Replica sets (FCV 4.4+)

- Builds run "simultaneously across all data-bearing replica set members". The primary writes `startIndexBuild` to the oplog. Each member votes once it has finished indexing. The primary then writes `commitIndexBuild`, or `abortIndexBuild` if there are key violations, and the secondaries follow it.
- `commitQuorum`:
  - `"votingMembers"`, the default: all data-bearing voting members.
  - `"majority"`.
  - A number.
  - A replica-set tag.
  Under the default, "if a data-bearing voting node becomes unreachable… index builds can hang until that node comes back online". `setIndexCommitQuorum` changes the quorum of a build already running. The default can't be used if any voting member has `buildIndexes: false`.
- **Changed in 8.0:** `commitQuorum` controls when the primary commits. Write concern only controls how many members must replicate the commit oplog entry before the command returns. Before 8.0, write concern decided how many members had to finish the build.
- **Changed in 7.1:**
  - Index errors found during the collection scan, except duplicate-key errors, are returned immediately and stop the build.
  - A secondary that hits a build error can ask the primary to abort instead of crashing, unless it has already voted to commit.
  - A build can be stopped automatically when free disk space falls below `indexBuildMinAvailableDiskSpaceMB`, unless the member has already voted.
  - Before 7.1, a build error could crash a secondary.
- To abort a running build, use `dropIndexes`. The manual says: "Do *not* use `killOp`" on replica sets or sharded clusters.
- The connection that runs `createIndexes` waits until the build commits or aborts. (Inferred: the manual describes the command returning after commit, and doesn't document an asynchronous form.)

### Resumability

- After a clean shutdown (SIGTERM or `shutdown` with `force: true`) under the default `votingMembers` quorum, build progress is saved and resumes on restart. "An index build can resume from a saved checkpoint only once."
- After a crash, the build starts again from the beginning.
- On a standalone, an interrupted build is lost and has to be issued again.
- Since 5.0, progress is also saved across a rollback. If the rollback reverts the build itself, the index has to be created again.

### Rolling builds

A rolling build takes one member at a time out of the set as a standalone, builds the index there, then rejoins it. It is recommended only when CPU or cache pressure is extreme. For unique indexes, "you must stop all writes to the collection", otherwise the members can end up with inconsistent data. It needs node restarts and replica-set reconfiguration, so an application-level migration engine can't do it. A sharded variant exists ([Rolling builds on sharded clusters](https://www.mongodb.com/docs/manual/tutorial/build-indexes-on-sharded-clusters/)).

### Sharded clusters

- The build runs only on shards that hold data for the collection.
- With a unique index, "the create index operation may succeed on some of the shards… but not on others". The fix is to `dropIndex` from `mongos`.
- "A sharded cluster enforces a unique constraint across shards only when the unique index is on the shard key or includes the shard key as a prefix." Hashed indexes can't be unique.

### Same index twice, or changed options

- `createIndexes` with an identical spec and name does nothing. The reply has `numIndexesBefore == numIndexesAfter` and the `note` "all indexes already exist".
- The same key under a different name fails with code 85 `IndexOptionsConflict`. The error-code list also has 86 `IndexKeySpecsConflict` and 68 `IndexAlreadyExists` ([Error codes](https://www.mongodb.com/docs/manual/reference/error-codes/)). The manual doesn't say which spec conflicts return which code, so the adapter should treat 85, 86 and 68 all as "an index with a conflicting spec exists".
- Changing most options means dropping the index and creating it again, which leaves a window with no index. `collMod` can change `hidden`, `expireAfterSeconds`, `prepareUnique` and `unique` in place ([collMod](https://www.mongodb.com/docs/manual/reference/command/collMod/)).
- Since 5.0, a unique sparse index and a unique non-sparse index can share a key pattern. A basic index and a unique index can also share one ([Unique indexes](https://www.mongodb.com/docs/manual/core/index-unique/)). **A key pattern therefore doesn't always identify a single index.**

## 4. Unique index failure when duplicates exist

- "MongoDB cannot create a unique index… if the collection already contains data that would violate the unique constraint" ([Unique indexes](https://www.mongodb.com/docs/manual/core/index-unique/)).
- When the check happens: "the `mongod` checks all pre-existing and concurrently-written documents for violations… *after* the index build completes. If any documents violate the index constraints at the end of the build, the `mongod` terminates the build and throws an error" ([Index builds](https://www.mongodb.com/docs/manual/core/index-creation/)). The 7.1 early-abort rule explicitly excludes duplicate keys. **A unique build over duplicates therefore does the full build's work before it fails.** The primary then aborts the build on every member.
- While the build runs, the index doesn't enforce uniqueness: concurrent writes are recorded and checked at commit. So until the build commits, duplicate inserts succeed, and they can make the build fail.
- Missing and `null` values both index as `null`. A unique single-field index allows only one document that lacks the field. A unique partial index applies only to documents that match `partialFilterExpression`.

### Converting an existing index to unique (6.0+)

Sources: [Convert to unique](https://www.mongodb.com/docs/manual/core/index-unique/convert-to-unique/), [collMod](https://www.mongodb.com/docs/manual/reference/command/collMod/).

1. `collMod { index: { keyPattern|name, prepareUnique: true } }`, in its own command. From then on, new duplicate writes fail with an E11000 DuplicateKey error. Duplicates already present are not checked.
2. `collMod { index: { …, unique: true }, dryRun: true }` returns the violations, as an array of `{ ids: [ … ] }`.
3. Resolve the duplicates, then run `collMod { index: { …, unique: true } }`. It "scans the… index for duplicates and then converts it". `false` is not supported.

Details and limits:

- To abandon the conversion, set `prepareUnique: false`.
- If the list of conflicting `_id`s would exceed 8 MB, the command returns a "Too many conflicting documents" error instead.
- If another operation changes or drops the index during conversion, the command fails.
- `prepareUnique` isn't supported on time series collections.
- On sharded collections, duplicates on any shard make the command return code 360 `CannotConvertIndexToUnique`, and no shard is converted. `prepareUnique` fails if the index key conflicts with the shard key.
- Both steps need the `collMod` action, which `dbAdmin` grants and `readWrite` does not.

This path avoids building a second index. It is the only documented way to add uniqueness that rejects new duplicates first and then verifies the existing data.

## 5. Duplicate-key errors

Sources: server [`duplicate_key_error_info.cpp`](https://github.com/mongodb/mongo/blob/master/src/mongo/db/storage/duplicate_key_error_info.cpp) and [`index_entry_comparison.cpp`](https://github.com/mongodb/mongo/blob/master/src/mongo/db/storage/index_entry_comparison.cpp) (master), [SERVER-37124](https://jira.mongodb.org/browse/SERVER-37124), [SERVER-50454](https://jira.mongodb.org/browse/SERVER-50454), [Error codes](https://www.mongodb.com/docs/manual/reference/error-codes/).

- **Code:** 11000 `DuplicateKey`. For single writes it appears as the error's `code`, and for batched writes in `writeErrors[i].code`.
- **`errmsg`:** `E11000 duplicate key error collection: <db.coll> index: <indexName> [collation: {...}] dup key: { <field>: <value>, ... }`. The index part is left out when no index exists, such as on a clustered collection's cluster key. **This is the only place the index name appears.**
- **Structured fields:**
  - `keyPattern`: the index key pattern.
  - `keyValue`: the duplicated key, with field names.
  - `hexEncoded`: present when a component was hex-encoded.
  - `collation`: present for collated indexes.
  - `foundValue` and `duplicateRid`: present only in some paths, such as test or internal ones.
- **History of the structured fields:**
  - `keyPattern` and `keyValue` arrived with server commit "SERVER-37124 Disambiguate DuplicateKey error and return keyPattern details in errorInfo object" (fix version 4.1.6, so 4.2).
  - SERVER-50454 (fixed in 4.4.18, 5.0.13 and 5.1.0) dealt with `keyValue` holding invalid UTF-8 from ICU collation keys, which made some drivers fail to decode the error. Current source hex-encodes string components when the index has a collation or the string isn't valid UTF-8, and sets `hexEncoded`. **So `keyValue` for a collated index isn't the user's value.**
- **Identifying the violated index:** `keyPattern` alone is ambiguous whenever two indexes share a key pattern (see §3). Reliable identification therefore needs one of two things: parse the index name out of `errmsg`, or require declared unique indexes to have key patterns that no other unique index on the collection uses. (The server documents no stable `indexName` field.)
- **Node driver:** for `insertOne`, `updateOne` and similar calls, the driver throws `new MongoServerError(res.writeErrors[0])`. The constructor copies every field except `errmsg`, `message` and `errorLabels` onto the error, so `err.code`, `err.keyPattern` and `err.keyValue` are available, with the message in `err.message` ([driver `error.ts`](https://github.com/mongodb/node-mongodb-native/blob/main/src/error.ts), [`operations/insert.ts`](https://github.com/mongodb/node-mongodb-native/blob/main/src/operations/insert.ts)). Bulk operations raise `MongoBulkWriteError`, whose `writeErrors[i].err` holds the raw document.

## 6. Bun client constraints

- Bun has no built-in MongoDB client, unlike `Bun.SQL` for PostgreSQL. Bun's guide says "MongoDB and Mongoose work with Bun with no extra configuration" ([Bun: Mongoose](https://bun.com/docs/guides/ecosystem/mongoose)). The supported path is the official `mongodb` npm driver (7.10.0 on 2026-12-15, `engines.node >= 20.19.0`).
- Everything in this document is a server command or field the driver passes through. The adapter can call `db.command({ listCollections, filter })`, `collection.listIndexes()`, `createIndexes` with `commitQuorum`, and `collMod`.

## 7. Implications for the decision in issue 175

These are inferences from the facts above, not decisions.

- A read-only check with only `read` can verify:
  - that a collection exists, with its type and UUID;
  - its validator, level and action, exactly as stored;
  - that each index exists with the expected spec, after normalising version differences.

  It can't verify:
  - that a build has finished, which needs `clusterMonitor` or `inprog`, otherwise Unverifiable;
  - that existing documents satisfy the validator, unless the level is `constraint` (9.0+);
  - cross-shard index consistency, which needs `checkMetadataConsistency`.
- Uniqueness exists only once the index build commits. Until then, duplicate inserts succeed. So a "building" unique index can't support Constraint Violation translation.
- Adding uniqueness to populated data is safest on 6.0+ with `prepareUnique`, then `dryRun`, then `unique`. The alternative, `createIndex({unique:true})`, fails only at the end of the full build, and on a sharded cluster it can leave a partially built index that has to be dropped from `mongos`.
- Validator and `prepareUnique`/`unique` changes need `collMod`. That fits the separate Migration Credential (`dbAdmin`), not the runtime `readWrite` role.
- Translating a duplicate-key error should match the index name from `errmsg` against declared names, and fall back to `keyPattern` only when it is unambiguous. `keyValue` mustn't be shown as user data for collated indexes.
