// Opt in only with disposable PostgreSQL and S3 storage. All fixtures have unique IDs.
import { randomUUID } from "node:crypto";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PostgresS3DatabaseAdapter } from "@univerjs-pro/collaboration-database-postgres-s3";
import { PostgresCommentDatabaseAdapter } from "@univerjs-pro/collaboration-comment-database-postgres";
import { PostgresFileDatabaseAdapter } from "@univerjs-pro/collaboration-file-database-postgres";
import { UniverType } from "@univerjs/protocol";
import pg from "pg";
import { expect, it } from "vitest";
import { convertUnit } from "../src/conversion/unit.js";
import { UniverserBlobStore } from "../src/s3.js";
import { createUniverserPool, UniverserDatabase } from "../src/source/universer-database.js";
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
