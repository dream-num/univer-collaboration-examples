# Offline migration from Universer 1.7.0 to Collaboration SDK 1.7.0

English | [简体中文](./README.zh-CN.md)

This tool reads PostgreSQL and S3 directly and writes to the SDK's PostgreSQL + S3 storage.
It supports this version pair, unencrypted source data and single-object files. Keep both sides
offline throughout the migration. No service endpoint or service token is required.

The tool migrates Sheet, Base, Doc, Slide, Board and PDF Units, including snapshots, edits,
live comments, referenced files and trash state. It skips permissions, collaborators, history
indexes and unreferenced files. Configure access controls before bringing the target online.

## Before migrating

1. Complete the Universer 1.7.0 database upgrade and any pending permanent deletions. Stop writes,
   back up the database and bucket, and give the tool read-only access to both.
2. Prepare an empty target database and a dedicated Sheet block bucket. Grant permission to create the
   `collaboration` schema and tables, read and write database rows, and read and write objects.
   The bucket must support conditional PUT with `If-None-Match: *`. The SDK database adapters
   initialize the tables on the first migration.
3. Configure the deployment's `PostgresS3DatabaseAdapter` with the same target bucket and
   `s3.prefix` as the tool. **Keep the SDK file service on the source bucket.** Referenced files
   such as images and PDFs retain their IDs and object keys. The tool registers them in place.
   Keep that bucket after cutover and disable cleanup jobs from the old deployment.
   The SDK can delete expired imports and exports and releases an object when its file is deleted.
   The tool rejects references to temporary imports or exports and distinct file IDs sharing
   an object. Resolve those references on the source before retrying.

## Run

Use Node.js 24 or later and pnpm. Install dependencies at the repository root. The following
example uses MinIO. Supply credentials through the environment.

```sh
pnpm install --frozen-lockfile
cd tools/universer-migration

export UNIVERSER_DATABASE_URL='postgres://reader:password@source:5432/univer'
export UNIVERSER_S3_ENDPOINT='http://minio:9000'
export UNIVERSER_S3_BUCKET='univer'
export UNIVERSER_S3_PATH_STYLE=true

export TARGET_DATABASE_URL='postgres://writer:password@target:5432/collaboration'
export TARGET_S3_ENDPOINT='http://minio:9000'
export TARGET_S3_BUCKET='collaboration'
export TARGET_S3_PATH_STYLE=true
# Set only if the SDK also uses s3.prefix = 'blocks'. Omit leading and trailing slashes.
export TARGET_BLOCK_PREFIX='blocks'

pnpm migrate --dry-run --manifest check.jsonl
```

Prefix every `S3_*` setting with `UNIVERSER_` for the source or `TARGET_` for the target.
For example, `UNIVERSER_S3_REGION` and `TARGET_S3_REGION` each default to `us-east-1`.
Path-style addressing defaults to `false`. Omit the endpoint for AWS defaults.
Set the prefixed `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` together or use the AWS SDK
default credential chain.

The dry run reads and converts source data and checks referenced files without connecting to the
target. Once every check passes, run the migration.

```sh
pnpm migrate --manifest migration.jsonl
```

## Check results and retry

Each run appends to the JSONL manifest. Use a fresh path per run. The `hard-deleted` line lists
permanently deleted IDs across the source database. Reserve those IDs in your application.
Each `unit` line contains an ID and a status. `checked` means the dry run passed, `migrated`
means the transaction committed, and `failed` includes an `error`. Exit codes are 0 for success,
1 for individual failures and 2 for a configuration error or interrupted batch.

Each Unit has its own transaction. The tool reserves its ID, inserts history, comments and file
registrations, writes and compares each block in S3, then commits. A rollback can leave unregistered
objects in S3. A retry reuses only byte-identical objects. Full runs require an empty target.
After fixing errors, keep both sides offline and retry only unfinished Units. Existing IDs fail.

```sh
pnpm migrate --unit '<id-1>' --unit '<id-2>' --manifest retry.jsonl
```

A process can exit between committing and recording the outcome. Compare IDs in the source
`universer.unit` and target `collaboration.units` tables if that happens. Before cutover, confirm
all expected IDs and trash states match and read representative documents and files from the target.

## Audit the migration

| Check | Code and rules |
| --- | --- |
| Source | [PostgreSQL](src/source/universer-database.ts) uses a read-only transaction per Unit. Sheet and Base share workbook tables. Doc, Slide, Board and PDF have separate snapshot tables. |
| Conversion | [Conversion](src/conversion/unit.ts) and [snapshots](src/conversion/snapshot-builder.ts) follow Universer 1.7.0's `SnapshotBizImpl`. The resource or block's `file_id` selects inline or external data. Missing references fail. Block IDs receive the `universer` prefix. Empty Unit creators become `universer-migration` in the Unit record. |
| Edit history | [Changesets](src/conversion/changeset-converter.ts) retain the revision 1 snapshot and subsequent revisions and authors. Stored mutations are already transformed. The tool normalizes baseRev and empty sid for the SDK. |
| Comments and files | [Comments](src/conversion/unit.ts) exclude deleted rows and inherit the root's solved state. [File discovery](src/conversion/file-references.ts) recognizes UUIDs in drawings and Base attachments, and PDF file references. |
| One Unit | [Migration](src/unit/migrate-unit.ts) reads and converts the source, then hands a [write plan](src/conversion/plan.ts) to the [target transaction](src/target/target-store.ts) and [block storage](src/target/blocks.ts). Trashed Units keep their deletion time. |
| Batch | [Batch runner](src/batch/run-migration.ts) selects Units, runs them serially, records results and closes resources. A failed Unit does not stop the next one. |

Run `pnpm test` in this directory for conversion tests. To include the [storage integration
tests](test/storage.test.mts), set `MIGRATION_TEST_DATABASE_URL`, `MIGRATION_TEST_S3_ENDPOINT`,
`MIGRATION_TEST_S3_BUCKET` and AWS SDK credentials before running `pnpm test`. Use a disposable
PostgreSQL database and MinIO bucket. The suite leaves fixture data behind.
