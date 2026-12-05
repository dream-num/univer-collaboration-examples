import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
// PDF conversion is opt-in: this side-effect import enables it before the Exchange Service starts.
import "@univerjs-pro/exchange-node/pdf";
import { SQLiteCommentDatabaseAdapter } from "@univerjs-pro/collaboration-comment-database-sqlite";
import { UniverCommentEndpoint } from "@univerjs-pro/collaboration-comment-endpoint";
import { UniverCommentService } from "@univerjs-pro/collaboration-comment-service";
import { migrateSQLiteCore, SQLiteDatabaseAdapter } from "@univerjs-pro/collaboration-database-sqlite";
import { UniverCollabEndpoint } from "@univerjs-pro/collaboration-endpoint";
import { UniverExchangeEndpoint } from "@univerjs-pro/collaboration-exchange-endpoint";
import { UniverExchangeService } from "@univerjs-pro/collaboration-exchange-service";
import { LocalFileBlobStore } from "@univerjs-pro/collaboration-file-blob-local";
import { SQLiteFileDatabaseAdapter } from "@univerjs-pro/collaboration-file-database-sqlite";
import { UniverFileEndpoint } from "@univerjs-pro/collaboration-file-endpoint";
import { UniverFileService } from "@univerjs-pro/collaboration-file-service";
import { SQLiteHistoryDatabaseAdapter } from "@univerjs-pro/collaboration-history-database-sqlite";
import { UniverHistoryEndpoint } from "@univerjs-pro/collaboration-history-endpoint";
import { UniverHistoryService } from "@univerjs-pro/collaboration-history-service";
import { UniverCollabService } from "@univerjs-pro/collaboration-service";
import { createNodeTransport } from "@univerjs-pro/collaboration-transport-node";
import { ErrorCode, type IAllowedRequest } from "@univerjs/protocol";
import { UnitRepository } from "./unit-repository";
import { createUnitRouter } from "./unit-routes";
import { UnitService } from "./unit-service";
import { DEMO_USER, ensureUnits, getSnapshotName, userProvider } from "./units";

// Configuration
const filename = process.env.DATABASE_PATH ?? fileURLToPath(new URL("../../.data/collaboration.sqlite", import.meta.url));
// Contents of images and attachments uploaded from the editors; their metadata shares the SQLite database.
const filesDirectory = process.env.FILES_PATH ?? fileURLToPath(new URL("../../.data/files", import.meta.url));
const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 3010);

// Storage
await mkdir(dirname(filename), { recursive: true });

// SDK 1.5.0 reads core schema v4; migrate an older database file in place (it backs up first).
if (existsSync(filename)) {
  await migrateSQLiteCore({ filename });
}
const database = new SQLiteDatabaseAdapter({ filename });
const unitRepository = new UnitRepository(filename);
const fileDatabase = new SQLiteFileDatabaseAdapter({ filename });
const blobStore = new LocalFileBlobStore({ directory: filesDirectory });
const commentDatabase = new SQLiteCommentDatabaseAdapter({ filename });
const historyDatabase = new SQLiteHistoryDatabaseAdapter({ filename });

// Services
const service = new UniverCollabService({ dbAdapter: database });
service.use("createUnit", async ({ unit, customData, request }, next) => {
  unit.metadata.name ??= customData.importName ?? (getSnapshotName(request.snapshot) || unit.unitID);
  unit.metadata.updatedAt = unit.createdAt;
  await next();
});
service.use("commitChangeset", async ({ unit }, next) => {
  unit.metadata.updatedAt = Date.now();
  await next();
});
const fileService = new UniverFileService({ database: fileDatabase, blobStore });
const exchangeService = new UniverExchangeService({ collabService: service, fileService });
// The imported Unit takes its name from the uploaded file.
exchangeService.use("import", async (context, next) => {
  const file = await fileService.getFile(context.request.fileID, context);
  if (file) {
    context.customData.importName = file.name.replace(/\.[^.]+$/, "").trim() || file.name;
  }
  await next();
});
const commentService = new UniverCommentService({ database: commentDatabase, userProvider });
const historyService = new UniverHistoryService({
  collabService: service,
  dbAdapter: historyDatabase,
  userProvider,
});

// Transport and Endpoints
const transport = createNodeTransport();
transport.use(async (context, next) => {
  context.userID = DEMO_USER.userId;
  await next();
});
const endpoint = new UniverCollabEndpoint(service);
endpoint.use("connect", async (context, next) => {
  context.member.name = DEMO_USER.displayName;
  await next();
});
// Dependencies first: the Transport disposes in reverse order, so Comment is released before its
// roomHost and Exchange before File.
transport.register(endpoint);
transport.register(new UniverCommentEndpoint({ service: commentService, roomHost: endpoint }));
transport.register(new UniverHistoryEndpoint(historyService));
transport.register(new UniverFileEndpoint(fileService));
transport.register(new UniverExchangeEndpoint(exchangeService));

// HTTP
const app = express();
const units = new UnitService(service, unitRepository);
app.use("/api/units", createUnitRouter(units));
app.post("/universer-api/authz/-/object/-/batch_allowed", express.json(), (request, response) => {
  const body = request.body as { requests?: IAllowedRequest[] };
  response.json({
    error: { code: ErrorCode.OK, message: "" },
    objectActions: (body.requests ?? []).map((item) => ({
      unitID: item.unitID,
      objectID: item.objectID,
      actions: item.actions.map((action) => ({ action, allowed: true })),
    })),
  });
});
app.use(express.static(fileURLToPath(new URL("../web", import.meta.url))));
const server = createServer(app);
transport.attach(server);

// Lifecycle
async function dispose() {
  // Transport owns Endpoint; the application releases the rest in reverse order of construction.
  await transport.dispose();
  if (server.listening) {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      // A stalled request would otherwise keep the process alive.
      server.closeAllConnections();
    });
  }
  await historyService.dispose();
  await commentService.dispose();
  await exchangeService.dispose();
  await fileService.dispose();
  await service.dispose();
  await historyDatabase.dispose();
  await commentDatabase.dispose();
  await blobStore.dispose();
  await fileDatabase.dispose();
  unitRepository.dispose();
  await database.dispose();
}

try {
  await ensureUnits(service);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  console.info(`All Unit is running at http://${host}:${port}`);
} catch (error) {
  await dispose();
  if ((error as NodeJS.ErrnoException | null)?.code === "EADDRINUSE") {
    console.error(
      `Port ${port} on ${host} is already in use. Stop the other process or run with a different PORT (for example, PORT=${port + 1}).`,
    );
    process.exit(1);
  }
  throw error;
}

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    void dispose().catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  });
}
