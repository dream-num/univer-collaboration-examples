# Universer migration

English | [简体中文](./README.zh-CN.md)

Use this tool to move existing documents and their edit history from Universer to the Univer
Collaboration SDK. New projects that start with the SDK can skip this step.

The tool reads the Universer PostgreSQL database and S3 bucket and writes to the SDK's PostgreSQL
and S3 storage. Keep writes stopped on both sides throughout the migration. You don't need to
start either collaboration service or supply a service token.

## Scope

- The source is **Universer 1.7.0**. Complete the database upgrade first if you use an older version.
- The target uses **Univer Collaboration SDK 1.7.0**, pinned in [`package.json`](./package.json).
- Both sides use PostgreSQL and S3-compatible storage. Source data must be unencrypted, with
  each file stored as a single object.
- The tool requires Node.js 24 or later and pnpm.

## What is migrated

| Data | Handling |
| --- | --- |
| Documents (Sheet, Doc, Slide, Board, Base, PDF) | Keeps document IDs, snapshots, changes, revision numbers, authors and timestamps. An empty document creator becomes `universer-migration` |
| Cell data | Writes blocks to the target bucket and prefixes block IDs with `universer` |
| Images, Base attachments and PDF files | Registers files referenced by drawing and attachment UUIDs or PDF metadata. Files stay in the source bucket with their original IDs and object keys |
| Comments | Keeps undeleted comments, authors, timestamps and resolution status |
| Documents in the trash | Preserves trash status and deletion time |
| Permanently deleted documents | Lists their IDs in the result file. Do not reuse these IDs |
| History indexes and unreferenced files | Skips them |
| Permissions and collaborators | Your application continues to provide them |

## Before migrating

1. Wait for permanent deletions to finish, stop writes on both sides and back up the Universer
   database and bucket. Give the migration account read-only access to both.
2. Prepare an empty target database. Allow the migration account to create the `collaboration`
   schema and tables and to read and write data. The tool creates the tables on the first migration.
3. Prepare a separate target bucket for cell data. Allow reads and conditional writes
   (`If-None-Match: *`). Configure the SDK's `PostgresS3DatabaseAdapter` with the same target
   bucket and `s3.prefix`.

**Keep the SDK file service on the Universer bucket.** Retain that bucket after cutover and
disable the old deployment's file cleanup jobs so images and attachments remain accessible.

## Usage

Install dependencies from the repository root. This example uses MinIO. Replace the database
URLs and credentials with your own.

```bash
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
```

Prefix every `S3_*` setting with `UNIVERSER_` for the source or `TARGET_` for the target.
`UNIVERSER_S3_REGION` and `TARGET_S3_REGION` default to `us-east-1`. Path-style addressing
defaults to `false`. Omit the endpoint for AWS defaults. Both sides use the AWS SDK default
credential chain unless you set the prefixed `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` together.

Check the source data and referenced files first. The dry run never connects to the target.

```bash
pnpm migrate --dry-run --manifest check.jsonl
```

Once the dry run passes, migrate all documents.

```bash
pnpm migrate --manifest migration.jsonl
```

| Option | Description |
| --- | --- |
| `--dry-run` | Check the source data and referenced files only |
| `--unit <id>` | Process one document. Repeat to select several, or omit to process all documents |
| `--manifest <path>` | Result file path, default `universer-migration-manifest.jsonl` |

## Result file

The tool processes one document at a time and appends one JSON object per line to the result
file. Use a fresh file for each run.

- `kind: "unit"` records a document's `unitID` and `status`. A status of `checked` means the dry
  run passed, `migrated` means the migration committed and `failed` includes the reason in `error`.
- `kind: "hard-deleted"` lists all permanently deleted document IDs in the source database,
  even when you select individual documents.

The command exits with 0 on success. If a document fails, the tool continues with the remaining
documents and exits with 1. Configuration errors and interrupted batches return 2.

## Retry and cut over

A full migration requires an empty target. **The tool never overwrites an existing document.**
If some documents fail, keep writes stopped on both sides, fix the errors and retry only
unfinished documents.

```bash
pnpm migrate --unit '<id-1>' --unit '<id-2>' --manifest retry.jsonl
```

- The dry run fails if a document references a temporary import or export, or if different file
  IDs share an object. Fix those references on the source to prevent SDK cleanup from deleting
  an object still in use.
- A database rollback can leave cell blocks in the target bucket. A retry reuses a block only
  if its bytes match exactly.
- If the process exits after a commit but before recording the result, compare document IDs in
  the source `universer.unit` and target `collaboration.units` tables.

Before switching over, confirm that document IDs and trash states match, open a few documents
and their attachments, and configure access controls.

## Tests

Run `pnpm test` in the tool directory. To include storage integration tests, use a disposable
PostgreSQL database and MinIO bucket. Set `MIGRATION_TEST_DATABASE_URL`,
`MIGRATION_TEST_S3_ENDPOINT`, `MIGRATION_TEST_S3_BUCKET` and AWS SDK credentials.
The tests leave fixture data behind.
