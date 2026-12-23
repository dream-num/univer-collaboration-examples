import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { S3FileBlobStore } from "@univerjs-pro/collaboration-file-blob-s3";
import { PostgresFileDatabaseAdapter } from "@univerjs-pro/collaboration-file-database-postgres";
import { UniverFileService } from "@univerjs-pro/collaboration-file-service";
import { Pool } from "pg";
import { PostgresExchangeTaskStore } from "./exchange-store.js";

export interface SharedStorage {
  readonly pool: Pool;
  readonly fileService: UniverFileService;
  readonly taskStore: PostgresExchangeTaskStore;
  dispose(): Promise<void>;
}

export async function createSharedStorage(
  label: string,
  options: { readonly cleanupFiles?: boolean } = {},
): Promise<SharedStorage> {
  const databaseURL = process.env.DATABASE_URL ?? "postgres://univer:univer@127.0.0.1:5432/collaboration";
  const s3Endpoint = process.env.S3_ENDPOINT ?? "http://127.0.0.1:9000";
  const s3Region = process.env.S3_REGION ?? "us-east-1";
  const s3Bucket = process.env.S3_BUCKET ?? "univer-files";
  const s3AccessKeyId = process.env.S3_ACCESS_KEY_ID ?? "univer";
  const s3SecretAccessKey = process.env.S3_SECRET_ACCESS_KEY ?? "univer-secret";

  const pool = new Pool({ connectionString: databaseURL });
  pool.on("error", (error) => console.error(`[${label}] postgres idle connection error: ${error.message}`));
  await requireDatabaseSchema(pool);

  // S3-compatible client (RustFS in compose.yaml; swap endpoint/credentials for AWS S3, OSS, MinIO, or R2).
  // `requestChecksumCalculation: "WHEN_REQUIRED"` ensures compatibility with S3-compatible services.
  const s3Client = new S3Client({
    region: s3Region,
    endpoint: s3Endpoint,
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: s3AccessKeyId,
      secretAccessKey: s3SecretAccessKey,
    },
  });
  await ensureBucket(s3Client, s3Bucket);

  const fileDatabase = await PostgresFileDatabaseAdapter.create({ pool });
  const blobStore = new S3FileBlobStore({
    client: s3Client,
    bucket: s3Bucket,
    prefix: "files",
  });
  const fileService = new UniverFileService({
    database: fileDatabase,
    blobStore,
    ...(options.cleanupFiles === false ? { cleanup: false } : {}),
  });
  const taskStore = new PostgresExchangeTaskStore(pool);

  return {
    pool,
    fileService,
    taskStore,
    async dispose() {
      await fileService.dispose();
      await fileDatabase.dispose();
      s3Client.destroy();
      await pool.end();
    },
  };
}

/** Fails fast when schema.sql has not been applied, instead of failing on the first request. */
async function requireDatabaseSchema(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{
    units: string | null;
    files: string | null;
    exchangeTasks: string | null;
  }>(`
    SELECT
      to_regclass('collaboration.units') AS units,
      to_regclass('collaboration.files') AS files,
      to_regclass('collaboration.exchange_tasks') AS "exchangeTasks"
  `);
  const row = rows[0];
  if (!row?.units || !row?.files || !row?.exchangeTasks) {
    await pool.end();
    throw new Error("Database schema is missing or outdated. Apply examples/multi-node/schema.sql first.");
  }
}

async function ensureBucket(client: S3Client, bucket: string): Promise<void> {
  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "BucketAlreadyOwnedByYou" || name === "BucketAlreadyExists") {
      return;
    }
    throw error;
  }
}
