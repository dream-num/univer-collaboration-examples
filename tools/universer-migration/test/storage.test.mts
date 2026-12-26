// Opt in only with disposable PostgreSQL and S3 storage. Source fixtures live in a rolled-back transaction.
import { randomUUID } from "node:crypto";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PostgresS3DatabaseAdapter } from "@univerjs-pro/collaboration-database-postgres-s3";
import { PostgresCommentDatabaseAdapter } from "@univerjs-pro/collaboration-comment-database-postgres";
import { PostgresFileDatabaseAdapter } from "@univerjs-pro/collaboration-file-database-postgres";
import { UniverType } from "@univerjs/protocol";
import pg from "pg";
import { expect, it, vi } from "vitest";
import { convertUnit } from "../src/conversion/unit.js";
import { UniverserBlobStore } from "../src/s3.js";
import { createUniverserPool, UnitTablesReader, UniverserDatabase } from "../src/source/universer-database.js";
import { migrateUnit } from "../src/unit/migrate-unit.js";
import { TargetStore } from "../src/target/target-store.js";

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "rolls back after a PUT, retries, and refuses to overwrite a committed Unit",
  async () => {
    const pool = new pg.Pool({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
    const client = new S3Client({
      region: "us-east-1",
      endpoint: process.env.MIGRATION_TEST_S3_ENDPOINT!,
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
    });
    const unitID = randomUUID();
    const storage = { client, bucket: process.env.MIGRATION_TEST_S3_BUCKET!, prefix: "migration-test" };
    const source = {
      ...convertUnit(
        {
          unit: {
            unitID,
            type: UniverType.UNIVER_SHEET,
            creator: "user",
            name: "demo",
            createdAtMs: 123,
            deletedAtMs: null,
            purgeStatus: "",
            customerIdempotencyKey: null,
            customerMetaData: "",
          },
          snapshots: [1, 2].map((revision) => ({
            row: {
              revision,
              snapshotID: String(revision),
              sheetOrder: ["s"],
              blockIDsBySheet: { s: ["b"] },
              resourceIDs: [],
              originalMeta: "{}",
            },
            worksheets: [{ sheetID: "s", type: 0, name: "Sheet", rowCount: 10, columnCount: 5, originalMeta: "{}" }],
          })),
          resources: [],
          blocks: [{ blockID: "b", startRow: 0, endRow: 9, fileID: "", rows: '{"0":{"0":{"v":"data"}}}' }],
          changesets: [
            {
              revision: 2,
              type: UniverType.UNIVER_SHEET,
              sid: "",
              reqID: 1,
              userID: "editor",
              mutations: [{ id: "edit", data: "{}" }],
              createdAtMs: 4567,
            },
          ],
          comments: [
            {
              threadID: "r",
              replyID: "r",
              userID: "author",
              content: "hello",
              mention: [],
              solved: 0,
              createdAtMs: 321,
              updatedAtMs: 654,
            },
          ],
        },
        new Map(),
      ),
      files: [
        {
          fileID: unitID,
          name: "test.png",
          size: 8,
          source: 3,
          assign: unitID,
          blobKey: `image/${unitID}`,
          contentType: "image/png",
          createdAt: 321,
        },
      ],
    };
    try {
      const blobs = new UniverserBlobStore(client, storage.bucket);
      const key = `migration-test/${unitID}/truncated`;
      await client.send(new PutObjectCommand({ Bucket: storage.bucket, Key: key, Body: Buffer.alloc(0) }));
      await expect(blobs.read(key, 206)).rejects.toThrow("Unexpected size");
      expect(await blobs.read(key, 0)).toHaveLength(0);

      const target = await TargetStore.open(pool, storage);
      const core = await PostgresS3DatabaseAdapter.create({ pool, s3: storage });
      const ctx = { userID: "test", customData: {}, request: { unitID } };
      let failRead = true;
      client.middlewareStack.add(
        (next, context) => async (args) => {
          if (failRead && context.commandName === "GetObjectCommand") throw new Error("read failed");
          return next(args);
        },
        { step: "initialize" },
      );
      await expect(target.insert(source)).rejects.toThrow("read failed");
      expect(await core.getUnit(ctx, unitID)).toBeNull();
      for (const table of ["snapshots", "changesets", "comments", "sheet_blocks", "files"]) {
        const key = table === "files" ? "file_id" : "unit_id";
        expect((await pool.query(`SELECT 1 FROM collaboration.${table} WHERE ${key}=$1`, [unitID])).rowCount).toBe(0);
      }
      failRead = false;
      const changed = source.blocks.map((block) => ({ ...block, data: new Uint8Array([1]) }));
      await expect(target.insert({ ...source, blocks: changed })).rejects.toThrow("differs");
      await target.insert(source);
      const alias = {
        ...source,
        record: { ...source.record, unitID: randomUUID() },
        snapshots: [],
        changesets: [],
        blocks: [],
        comments: [],
        files: [{ ...source.files[0]!, fileID: randomUUID() }],
      };
      await expect(target.insert(alias)).rejects.toThrow("already registered");
      await target.insert({ ...alias, files: source.files });
      await expect(target.assertEmpty()).rejects.toThrow("empty target");
      await expect(target.insert({ ...source, deletedAtMs: 999 })).rejects.toThrow("already exists");
      expect(await core.getUnit(ctx, unitID)).toMatchObject({ headRevision: 2, creatorID: "user", createdAt: 123 });
      expect(await core.getChangesets(ctx, unitID, { from: 1 })).toMatchObject([
        { revision: 2, userID: "editor", createTime: 4 },
      ]);
      for (const revision of [1, 2]) {
        expect((await core.getSnapshot(ctx, unitID, { revision }))?.rev).toBe(revision);
      }
      const block = await core.getSheetBlock(ctx, unitID, "universerb");
      expect(block?.data).toEqual(source.blocks[0]!.data);
      const comments = await PostgresCommentDatabaseAdapter.create({ pool });
      expect(
        await comments.getComment(
          { unitID, threadID: "r", replyID: "r" },
          { ...ctx, memberID: "test", request: { unitID, threadIDs: ["r"] } },
        ),
      ).toMatchObject({ content: "hello", createdAt: 321 });
      const files = await PostgresFileDatabaseAdapter.create({ pool });
      expect(await files.get(unitID, { ...ctx, request: { fileID: unitID } })).toMatchObject({
        blobKey: `image/${unitID}`,
        createdAt: 321,
      });
    } finally {
      client.destroy();
      await pool.end();
    }
  },
  30_000,
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "survives PostgreSQL disconnects while waiting between queries and reconnects for the next Unit",
  async () => {
    const pool = createUniverserPool(process.env.MIGRATION_TEST_DATABASE_URL!, 1);
    try {
      const source = new UniverserDatabase(pool);
      await pool.query("SET idle_in_transaction_session_timeout = '100ms'");
      await expect(
        source.readConsistently(async () => {
          await new Promise((resolve) => setTimeout(resolve, 400));
        }),
      ).rejects.toThrow(/timeout/);
      await expect(source.readConsistently(async () => "next")).resolves.toBe("next");
    } finally {
      await pool.end();
    }
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "checks a selected Unit's files against object keys owned by unselected Units",
  async () => {
    const pool = createUniverserPool(process.env.MIGRATION_TEST_DATABASE_URL!, 1);
    const client = await pool.connect();
    const s3 = new S3Client({ region: "us-east-1" });
    try {
      // Roll back the fixture, including the schema. Never use an existing Universer schema.
      await client.query("BEGIN");
      await client.query(`
        CREATE SCHEMA universer;
        CREATE VIEW universer.unit AS
          SELECT 'selected' AS unit_id, ${UniverType.UNIVER_BASE} AS type, 'owner' AS creator, 'Base' AS name,
            now() AS created_at, NULL AS deleted_at, '' AS purge_status,
            NULL AS customer_idempotency_key, NULL AS customer_meta_data;
        CREATE VIEW universer.workbook_top_snapshot AS
          SELECT 1 AS id, 'selected' AS unit_id, 1 AS revision, 's' AS snapshot_id, '[]'::jsonb AS worksheets,
            '{}'::jsonb AS sheet_blocks, '[]'::jsonb AS resources, '{}'::jsonb AS original_meta, NULL AS deleted_at;
        CREATE TABLE universer.worksheet (
          unit_id text, snapshot_id text, sheet_id text, type int, name text, row_count int, column_count int,
          original_meta jsonb, deleted_at timestamptz
        );
        CREATE TABLE universer.changeset (
          unit_id text, revision int, type int, user_id text, mutations jsonb, sid text, req_id int,
          created_at timestamptz DEFAULT now(), deleted_at timestamptz
        );
        CREATE TABLE universer.unit_comment (
          id int, unit_id text, thread_id text, reply_id text, user_id text, content text, mention jsonb,
          solved int, created_at timestamptz, updated_at timestamptz, deleted_at timestamptz
        );
        CREATE TABLE universer.file_block (
          block_id text, object_key text, cipher_key text, deleted_at timestamptz
        );
        CREATE TABLE universer.file_meta (
          file_id text, name text, size bigint, source integer, assign text, block_list jsonb,
          created_at timestamptz DEFAULT now(), deleted_at timestamptz
        );
        INSERT INTO universer.file_block (block_id, object_key) VALUES ('a', 'shared'), ('b', 'shared');
      `);
      const data = String.raw`{"value":[{"id":"a","name":"image.png","sourceType":"\u0055UID","source":"first"}]}`;
      await client.query(
        `INSERT INTO universer.changeset (unit_id, revision, type, user_id, mutations, sid, req_id)
         VALUES ('selected', 2, $1, 'owner', $2, 'sid', 1)`,
        [UniverType.UNIVER_BASE, JSON.stringify([{ id: "edit", data }])],
      );

      // Use the fixture transaction so the real source queries can see the uncommitted rows.
      const database = new UniverserDatabase(pool);
      vi.spyOn(database, "readConsistently").mockImplementation((read) => read(new UnitTablesReader(client)));
      const blobs = new UniverserBlobStore(s3, "fixture");
      const check = vi.spyOn(blobs, "check").mockResolvedValue(undefined);
      const dryRun = () => migrateUnit("selected", { database, blobs });
      await expect(dryRun()).rejects.toThrow("Missing referenced files: first");

      await client.query(`
        INSERT INTO universer.file_meta (file_id, name, size, source, assign, block_list)
          VALUES ('first', 'image.png', 8, 3, 'selected', '["a"]'),
                 ('second', 'image.png', 8, 3, 'unselected', '["b"]');
      `);
      await expect(dryRun()).rejects.toThrow("Files first and second share an object");
      expect(check).not.toHaveBeenCalled();
      await client.query("UPDATE universer.file_meta SET deleted_at = now() WHERE file_id = 'second'");
      await expect(dryRun()).resolves.toMatchObject({ status: "checked", files: 1 });
      expect(check).toHaveBeenCalledWith("shared", 8);
    } finally {
      s3.destroy();
      try {
        await client.query("ROLLBACK");
      } finally {
        client.release(true);
        await pool.end();
      }
    }
  },
);
