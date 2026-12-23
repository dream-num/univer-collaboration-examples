import { PostgresS3DatabaseAdapter } from "@univerjs-pro/collaboration-database-postgres-s3";
import { ExchangeJobRunner } from "@univerjs-pro/collaboration-exchange-service";
import { S3FileBlobStore } from "@univerjs-pro/collaboration-file-blob-s3";
import { PostgresFileDatabaseAdapter } from "@univerjs-pro/collaboration-file-database-postgres";
import { UniverFileService } from "@univerjs-pro/collaboration-file-service";
import { UniverCollabService } from "@univerjs-pro/collaboration-service";
import { startRabbitMqExchangeJobConsumer } from "../shared/exchange-queue.js";
import { PostgresExchangeTaskStore } from "../shared/exchange-store.js";
import { createPostgresPool } from "../shared/postgres.js";
import { createS3Client } from "../shared/s3.js";

const WORKER_ID = process.env.WORKER_ID ?? "worker-1";
const rabbitMqURL = process.env.RABBITMQ_URL ?? "amqp://univer:univer@127.0.0.1:5672";

// Independent Exchange Worker process:
// shares the PG + S3 collaboration adapter, File Service, and task store with the HTTP tiers,
// and consumes RabbitMQ one job at a time (prefetch = 1) without exposing HTTP.
const pool = await createPostgresPool(WORKER_ID, [
  "collaboration.units",
  "collaboration.files",
  "collaboration.exchange_tasks",
]);
const s3 = await createS3Client();

const database = await PostgresS3DatabaseAdapter.create({
  pool,
  s3: { client: s3.client, bucket: s3.bucket, prefix: "collaboration/blocks" },
});
const collabService = new UniverCollabService({ dbAdapter: database });
// Apply the JSON `importName` propagated from the Exchange intake node's `import` middleware.
collabService.use("createUnit", async ({ unit, customData }, next) => {
  if (typeof customData.importName === "string" && customData.importName.trim()) {
    unit.metadata.name ??= customData.importName.trim();
  }
  await next();
});

const fileDatabase = await PostgresFileDatabaseAdapter.create({ pool });
const blobStore = new S3FileBlobStore({ client: s3.client, bucket: s3.bucket, prefix: "files" });
// Disable periodic temp-file cleanup on Workers; intake nodes already run cleanup.
const fileService = new UniverFileService({ database: fileDatabase, blobStore, cleanup: false });

const taskStore = new PostgresExchangeTaskStore(pool);
const runner = new ExchangeJobRunner({
  collabService,
  fileService,
  taskStore,
  workerID: WORKER_ID,
});

const consumer = await startRabbitMqExchangeJobConsumer(rabbitMqURL, runner, WORKER_ID);
console.info(`[${WORKER_ID}] Exchange Worker started`);

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  console.info(`[${WORKER_ID}] shutting down Exchange Worker`);
  // 1. Stop accepting new RabbitMQ deliveries while keeping the channel open for acks.
  // 2. Wait up to 30s for any in-flight conversion to commit.
  // 3. Flush the ack and close RabbitMQ, then dispose services and shared clients in reverse order.
  await consumer.stopAccepting();
  await runner.dispose({ timeoutMs: 30_000 });
  await consumer.close();
  await collabService.dispose();
  await fileService.dispose();
  await fileDatabase.dispose();
  await pool.end();
  s3.client.destroy();
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void shutdown().catch((error) => {
    console.error(`[${WORKER_ID}] shutdown failed:`, error);
    process.exitCode = 1;
  }));
}
