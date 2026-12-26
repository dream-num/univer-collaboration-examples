// The SDK adapters own DDL. Their public write methods commit separately and generate timestamps.
// Use their 1.7.0 storage layout in one INSERT-only transaction to preserve times and retry failed Units.
import { randomUUID } from "node:crypto";
import { Encoder } from "@msgpack/msgpack";
import { PostgresCommentDatabaseAdapter } from "@univerjs-pro/collaboration-comment-database-postgres";
import { PostgresS3DatabaseAdapter } from "@univerjs-pro/collaboration-database-postgres-s3";
import { PostgresFileDatabaseAdapter } from "@univerjs-pro/collaboration-file-database-postgres";
import type { Pool, PoolClient } from "pg";
import type { FileRecord } from "@univerjs-pro/collaboration-file-service";
import type { UnitPlan } from "../conversion/plan.js";
import { allBlockIDs } from "../conversion/snapshot-builder.js";
import { inTransaction } from "../transaction.js";
import { storeBlock, type BlockStorage } from "./blocks.js";

const encoder = new Encoder({ ignoreUndefined: true });

export class TargetStore {
  private constructor(
    private readonly pool: Pool,
    private readonly storage: BlockStorage,
  ) {}

  static async open(pool: Pool, storage: BlockStorage): Promise<TargetStore> {
    await PostgresS3DatabaseAdapter.create({ pool, s3: storage });
    await PostgresCommentDatabaseAdapter.create({ pool });
    await PostgresFileDatabaseAdapter.create({ pool });
    const { rows } = await pool.query("SELECT component, version FROM collaboration.schema_versions");
    const versions = new Map(rows.map((row) => [row.component, Number(row.version)]));
    for (const [component, expected] of Object.entries({ "core-s3": 1, comment: 2, file: 1 })) {
      if (versions.get(component) !== expected) throw new Error(`Expected ${component} schema v${expected}`);
    }
    return new TargetStore(pool, storage);
  }

  // Full runs start from an empty database. Explicit --unit retries can coexist with earlier commits.
  async assertEmpty(): Promise<void> {
    const { rows } = await this.pool.query(`
      SELECT 1 FROM collaboration.units UNION ALL SELECT 1 FROM collaboration.comments
      UNION ALL SELECT 1 FROM collaboration.files LIMIT 1`);
    if (rows.length) throw new Error("Full migration requires an empty target. Retry failed Units with --unit");
  }

  async insert(plan: UnitPlan): Promise<void> {
    await inTransaction(this.pool, "BEGIN", async (client) => {
      await insertUnit(client, plan);
      await insertHistory(client, plan);
      await insertComments(client, plan);
      for (const file of plan.files) await registerFile(client, file);

      for (const block of plan.blocks) {
        await storeBlock(this.storage, plan.record.unitID, block.id, Buffer.from(encoder.encode(block)));
      }
      if (plan.blocks.length) {
        await client.query("INSERT INTO collaboration.sheet_blocks (unit_id, block_id) SELECT $1, unnest($2::text[])", [
          plan.record.unitID,
          plan.blocks.map((block) => block.id),
        ]);
      }
    });
  }
}

// The unique unit_id reserves the ID before any other write, including S3. This also rejects tombstones.
async function insertUnit(client: PoolClient, { record, deletedAtMs }: UnitPlan): Promise<void> {
  const result = await client.query(
    `INSERT INTO collaboration.units
       (unit_id, type, head_revision, creator_id, created_at_ms, metadata, deleted_status, deleted_at_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (unit_id) DO NOTHING`,
    [
      record.unitID,
      record.type,
      record.headRevision,
      record.creatorID,
      record.createdAt,
      record.metadata,
      deletedAtMs === null ? null : "soft",
      deletedAtMs,
    ],
  );
  if (!result.rowCount) throw new Error(`Target unit ${record.unitID} already exists`);
}

// core-s3 v1: getSnapshot decodes ISnapshot. getChangesets combines the protocol payload with JSONB metadata.
async function insertHistory(client: PoolClient, plan: UnitPlan): Promise<void> {
  for (const snapshot of plan.snapshots) {
    await client.query(
      "INSERT INTO collaboration.snapshots (unit_id, revision, payload, block_ids) VALUES ($1,$2,$3,$4)",
      [snapshot.unitID, snapshot.rev, Buffer.from(encoder.encode(snapshot)), allBlockIDs(snapshot)],
    );
  }
  for (const { record, createdAtMs } of plan.changesets) {
    const { metadata, ...payload } = record;
    await client.query(
      `INSERT INTO collaboration.changesets
         (unit_id, revision, base_revision, sid, req_id, created_at_ms, payload, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        record.unitID,
        record.revision,
        record.baseRev,
        record.sid,
        record.reqId,
        createdAtMs,
        Buffer.from(encoder.encode(payload)),
        metadata,
      ],
    );
  }
}

// comment v2: Universer has no directed replies, attachment list or reactions. Leave those fields unset.
async function insertComments(client: PoolClient, plan: UnitPlan): Promise<void> {
  for (const comment of plan.comments) {
    await client.query(
      `INSERT INTO collaboration.comments
         (unit_id, thread_id, reply_id, author_user_id, content, mentions, solved, created_at, updated_at, generation)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        plan.record.unitID,
        comment.threadID,
        comment.replyID,
        comment.authorUserID,
        comment.content,
        comment.mentions,
        comment.solved,
        comment.createdAtMs,
        comment.updatedAtMs,
        randomUUID(),
      ],
    );
  }
}

// file v1: an embedded file shared by Units must resolve to exactly the same registration.
async function registerFile(client: PoolClient, file: FileRecord): Promise<void> {
  const conflict = await client.query(
    "SELECT file_id FROM collaboration.files WHERE blob_key = $1 AND file_id <> $2 LIMIT 1",
    [file.blobKey, file.fileID],
  );
  if (conflict.rowCount) throw new Error(`Object for ${file.fileID} already registered as ${conflict.rows[0].file_id}`);
  const values = [
    file.fileID,
    file.name,
    file.size,
    file.contentType,
    file.source,
    file.assign,
    file.blobKey,
    file.createdAt,
  ];
  const result = await client.query(
    `INSERT INTO collaboration.files (file_id, name, size, content_type, source, assign, blob_key, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (file_id) DO NOTHING`,
    values,
  );
  if (result.rowCount) return;
  const existing = await client.query(
    `SELECT 1 FROM collaboration.files WHERE file_id=$1 AND name=$2 AND size=$3 AND content_type=$4
       AND source=$5 AND assign=$6 AND blob_key=$7 AND created_at=$8`,
    values,
  );
  if (!existing.rowCount) throw new Error(`Target file ${file.fileID} has different metadata`);
}
