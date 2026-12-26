# Migrate from Universer to the Univer Collaboration SDK

English | [简体中文](./README.zh-CN.md)

Universer is Univer's earlier collaboration server, delivered as Docker images and connected to business
systems through USIP. New collaboration features are built on the Univer Collaboration SDK. This tool is
for deployments that already store documents in Universer and are moving to the SDK; **if you start with
the SDK directly, you do not need it.**

Use this tool to migrate documents and edit history offline from **Universer 1.7.0** to the
**Univer Collaboration SDK 1.7.0**. Both deployments must use PostgreSQL and S3-compatible
storage. The tool accesses storage directly, so neither collaboration service needs to run.

## What moves to the SDK

The tool supports Sheet, Doc, Slide, Board, Base and PDF. Source data must be unencrypted,
with each file stored as a single object.

| Data | After migration |
| --- | --- |
| Documents and edit history | Document IDs, snapshots, changes, revision numbers, authors and timestamps are preserved. Missing document creators default to `universer-migration` |
| Cell data | The target bucket stores the cell blocks |
| Images, Base attachments and files referenced by PDFs | The SDK reads files from the source bucket using their original IDs and object keys. The tool identifies images and Base attachments by UUID |
| Comments | Undeleted comments retain their authors, timestamps and resolution status |
| Trash | Documents stay in the trash with their original deletion times |

Your application continues to provide permissions and collaborators. The tool skips history
indexes and unreferenced files.

## Prepare the databases and buckets

Upgrade older Universer deployments to 1.7.0 first. **Stop writes on both sides before the
dry run and keep them stopped until cutover.**

1. Wait for permanent deletions to finish. After stopping writes, back up the source database
   and bucket. Give the migration account read-only access to both.
2. Prepare an empty target database. Allow the migration account to create the `collaboration`
   schema and tables and to read and write data. The tool creates the tables on first migration.
3. Prepare a separate target bucket for cell data. Allow reads and conditional writes
   (`If-None-Match: *`). Configure the SDK's `PostgresS3DatabaseAdapter` and the migration tool
   with the same target bucket and object key prefix.

**Keep the SDK file service on the source bucket.** The tool registers referenced files in
place. Retain this bucket after cutover and disable the old Universer cleanup jobs so images
and attachments remain accessible.

## Configure connections

Use Node.js 24 or later and pnpm. Run these commands from the repository root.

```bash
pnpm install --frozen-lockfile
cd tools/universer-migration
```

This example uses MinIO. Replace the addresses, database credentials and bucket names with your own.

```bash
export UNIVERSER_DATABASE_URL='postgres://reader:password@source:5432/univer'
export UNIVERSER_S3_ENDPOINT='http://minio:9000'
export UNIVERSER_S3_BUCKET='univer'
export UNIVERSER_S3_PATH_STYLE=true

export TARGET_DATABASE_URL='postgres://writer:password@target:5432/collaboration'
export TARGET_S3_ENDPOINT='http://minio:9000'
export TARGET_S3_BUCKET='collaboration'
export TARGET_S3_PATH_STYLE=true
```

If the SDK sets `s3.prefix`, set `TARGET_BLOCK_PREFIX` to the same value without leading or
trailing `/` characters. For the default AWS S3 endpoint, omit the corresponding `*_S3_ENDPOINT` and
`*_S3_PATH_STYLE` settings.

Both sides default to `us-east-1` and the AWS SDK credential chain. To override these defaults,
set the following variables for each bucket. Supply both keys together.

| Setting | Source bucket | Target bucket |
| --- | --- | --- |
| Region | `UNIVERSER_S3_REGION` | `TARGET_S3_REGION` |
| Access key ID | `UNIVERSER_S3_ACCESS_KEY_ID` | `TARGET_S3_ACCESS_KEY_ID` |
| Secret access key | `UNIVERSER_S3_SECRET_ACCESS_KEY` | `TARGET_S3_SECRET_ACCESS_KEY` |

## Check the source data

```bash
pnpm migrate --dry-run --manifest check.jsonl
```

The dry run checks source data and referenced files without connecting to the target.
Documents that pass are marked `checked`. For each
`failed` document, read its `error` in `check.jsonl`, fix the problem and repeat the dry run.
Common causes include missing files, references to temporary imports or exports, and different
file IDs sharing one object.

## Migrate all documents

Once the dry run passes, run the migration in the same terminal.

```bash
pnpm migrate --manifest migration.jsonl
```

In this example, two documents migrated successfully and one had been permanently deleted.

```text
budget-2026 migrated
meeting-notes migrated
Units: 2, failed: 0, reserved IDs: 1. Manifest: migration.jsonl
```

`--manifest` sets the result file path and defaults to `universer-migration-manifest.jsonl`.
The tool appends one JSON object per line. Use a fresh file for each run to keep results separate.

- An entry with `kind: "unit"` records a document's `unitID` and `status`. A status of `migrated` means the
  document was committed. For `failed` entries, see `error`.
- The entry with `kind: "hard-deleted"` lists all permanently deleted document IDs in the source database.
  The summary counts them under `reserved IDs`. Do not reuse these IDs.

| Exit code | Next step |
| --- | --- |
| `0` | After a successful dry run, start the migration. After a successful migration, verify the target data |
| `1` | The tool continued past individual failures. Check entries with a `status` of `failed` |
| `2` | A configuration or batch error stopped the run. Read the terminal error and check which documents committed |

## Retry unfinished documents

Each document commits separately. **The tool rejects IDs that already exist on the target.**
If the process stops after a commit, the last result may be missing. Compare `unit_id` values
in the source `universer.unit` and target `collaboration.units` tables before retrying.

A full migration requires an empty target. If some documents have already committed, retry
only the remaining ones. For example, if only `budget-2026` failed, fix the error and pass
its `unitID` to `--unit`.

```bash
pnpm migrate --unit budget-2026 --manifest retry.jsonl
```

Repeat `--unit` to retry several documents. A database rollback can leave cell blocks in the
target bucket. The tool reuses a block only if its bytes match exactly.

## Switch to the SDK

Compare document IDs and trash states on both sides. Open a few documents and check their
contents, edit history and attachments. Once you've verified that users have the expected
access, switch your application to the SDK and resume writes.
