import { PostgresDatabaseAdapter } from "@univerjs-pro/collaboration-database-postgres";
import { ExchangeJobRunner } from "@univerjs-pro/collaboration-exchange-service";
import { UniverCollabService } from "@univerjs-pro/collaboration-service";
import { createClient } from "redis";
import { startExchangeJobConsumer } from "./exchange-queue.js";
import { createSharedStorage } from "./storage.js";

const WORKER_ID = process.env.WORKER_ID ?? "worker-1";
const redisURL = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";

// Independent Exchange Worker process:
// connects to the shared PostgreSQL database, S3 object store, and Redis job queue,
// and runs conversions one job at a time (concurrency = 1 per process) without exposing HTTP.
const storage = await createSharedStorage(WORKER_ID, { cleanupFiles: false });
const database = await PostgresDatabaseAdapter.create({ pool: storage.pool });
const collabService = new UniverCollabService({ dbAdapter: database });

// Apply the JSON `importName` propagated from the Exchange Service node's `import` middleware.
collabService.use("createUnit", async ({ unit, customData }, next) => {
  if (typeof customData.importName === "string" && customData.importName.trim()) {
    unit.metadata.name ??= customData.importName.trim();
  }
  await next();
});

const runner = new ExchangeJobRunner({
  collabService,
  fileService: storage.fileService,
  taskStore: storage.taskStore,
  workerID: WORKER_ID,
});

const redis = createClient({ url: redisURL });
redis.on("error", (error) => console.error(`[${WORKER_ID}] redis error: ${error.message}`));
await redis.connect();

const consumer = startExchangeJobConsumer(redis, runner, WORKER_ID);
console.info(`[${WORKER_ID}] Exchange Worker started`);

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  console.info(`[${WORKER_ID}] shutting down Exchange Worker`);
  // Stop polling new jobs first, then wait up to 30s for any in-flight conversion to commit.
  await consumer.stop();
  await runner.dispose({ timeoutMs: 30_000 });
  await redis.close();
  await collabService.dispose();
  await storage.dispose();
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void shutdown().catch((error) => {
    console.error(`[${WORKER_ID}] shutdown failed:`, error);
    process.exitCode = 1;
  }));
}
