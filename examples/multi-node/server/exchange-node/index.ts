import { createServer } from "node:http";
import { UniverExchangeEndpoint } from "@univerjs-pro/collaboration-exchange-endpoint";
import { UniverExchangeService } from "@univerjs-pro/collaboration-exchange-service";
import { S3FileBlobStore } from "@univerjs-pro/collaboration-file-blob-s3";
import { PostgresFileDatabaseAdapter } from "@univerjs-pro/collaboration-file-database-postgres";
import { UniverFileEndpoint } from "@univerjs-pro/collaboration-file-endpoint";
import { UniverFileService } from "@univerjs-pro/collaboration-file-service";
import { createNodeTransport } from "@univerjs-pro/collaboration-transport-node";
import { RabbitMqExchangeJobDispatcher } from "../shared/exchange-queue.js";
import { PostgresExchangeTaskStore } from "../shared/exchange-store.js";
import { createPostgresPool } from "../shared/postgres.js";
import { createS3Client } from "../shared/s3.js";

const USER_ID = "demo-user";
const NODE_ID = process.env.NODE_ID ?? "exchange-a";
const rabbitMqURL = process.env.RABBITMQ_URL ?? "amqp://univer:univer@127.0.0.1:5672";

// Stateless File + Exchange HTTP intake node:
// serves file uploads/downloads and decoupled Exchange task intake without running
// real-time collaboration rooms, native conversions, or consuming a collaboration node seat.
const pool = await createPostgresPool(NODE_ID, ["collaboration.files", "collaboration.exchange_tasks"]);
const s3 = await createS3Client();

const fileDatabase = await PostgresFileDatabaseAdapter.create({ pool });
const blobStore = new S3FileBlobStore({ client: s3.client, bucket: s3.bucket, prefix: "files" });
const fileService = new UniverFileService({ database: fileDatabase, blobStore });

const taskStore = new PostgresExchangeTaskStore(pool);
const exchangeDispatcher = await RabbitMqExchangeJobDispatcher.create(rabbitMqURL, NODE_ID);
const exchangeService = new UniverExchangeService({
  fileService,
  taskStore,
  dispatcher: exchangeDispatcher,
});
// Propagate the imported filename as plain JSON `customData` so Exchange Workers name the new Unit.
exchangeService.use("import", async (context, next) => {
  const file = await fileService.getFile(context.request.fileID, context);
  if (file) {
    context.customData.importName = file.name.replace(/\.[^.]+$/, "").trim() || file.name;
  }
  await next();
});

const transport = createNodeTransport();
transport.use(async (context, next) => {
  // Use a fixed identity for this demo; production applications should authenticate here.
  context.userID = USER_ID;
  context.response.setHeader("X-Exchange-Node", NODE_ID);
  context.response.once("finish", () => {
    console.info(`[${NODE_ID}] ${context.incomingMessage.method} ${context.route?.path} status=${context.response.statusCode}`);
  });
  await next();
});
// Dependencies first: Transport disposes Endpoints in reverse order, closing Exchange before File.
transport.register(new UniverFileEndpoint(fileService));
transport.register(new UniverExchangeEndpoint(exchangeService));

const server = createServer((request, response) => {
  if (request.method === "GET" && request.url === "/healthz") {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ node: NODE_ID }));
    return;
  }
  response.writeHead(404);
  response.end();
});
transport.attach(server);
server.listen(Number(process.env.PORT ?? 3010), process.env.HOST ?? "127.0.0.1");

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await transport.dispose();
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await exchangeService.dispose({ timeoutMs: 30_000 });
  await exchangeDispatcher.close();
  await fileService.dispose();
  await fileDatabase.dispose();
  await pool.end();
  s3.client.destroy();
}
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void shutdown().catch(() => {
    process.exitCode = 1;
  }));
}
