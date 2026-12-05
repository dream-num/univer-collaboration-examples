import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import express from "express";
import { LocaleType, type IWorkbookData } from "@univerjs/core";
import { migrateSQLiteCore, SQLiteDatabaseAdapter } from "@univerjs-pro/collaboration-database-sqlite";
import { UniverCollabEndpoint } from "@univerjs-pro/collaboration-endpoint";
import { UniverExchangeEndpoint } from "@univerjs-pro/collaboration-exchange-endpoint";
import { UniverExchangeService } from "@univerjs-pro/collaboration-exchange-service";
import { LocalFileBlobStore } from "@univerjs-pro/collaboration-file-blob-local";
import { SQLiteFileDatabaseAdapter } from "@univerjs-pro/collaboration-file-database-sqlite";
import { UniverFileEndpoint } from "@univerjs-pro/collaboration-file-endpoint";
import { UniverFileService } from "@univerjs-pro/collaboration-file-service";
import { UniverCollabService } from "@univerjs-pro/collaboration-service";
import { createNodeTransport } from "@univerjs-pro/collaboration-transport-node";
import { ErrorCode, UniverType } from "@univerjs/protocol";

const UNIT_ID = "exchange-sheet";
const USER_ID = `User-${randomUUID().slice(0, 4)}`;
const filename = ".data/collaboration.sqlite";
// File contents are written here; their metadata shares the SQLite database with the collaboration data.
const filesDirectory = resolve(".data/files");
const unitData: IWorkbookData = {
  id: UNIT_ID,
  rev: 1,
  name: "Exchange Sheet",
  appVersion: "",
  locale: LocaleType.EN_US,
  sheetOrder: ["sheet-1"],
  sheets: {
    "sheet-1": {
      id: "sheet-1",
      name: "Sheet 1",
      rowCount: 100,
      columnCount: 26,
      cellData: {
        0: {
          0: { v: "Edit this Sheet, then export it with the toolbar above." },
        },
      },
    },
  },
  styles: {},
  resources: [],
};

await mkdir(dirname(filename), { recursive: true });

// SDK 1.5.0 reads core schema v4; migrate an older database file in place (it backs up first).
if (existsSync(filename)) {
  await migrateSQLiteCore({ filename });
}
const database = new SQLiteDatabaseAdapter({ filename });
const service = new UniverCollabService({ dbAdapter: database });
const endpoint = new UniverCollabEndpoint(service);
const fileService = new UniverFileService({
  database: new SQLiteFileDatabaseAdapter({ filename }),
  blobStore: new LocalFileBlobStore({ directory: filesDirectory }),
});
const exchangeService = new UniverExchangeService({ collabService: service, fileService });
const transport = createNodeTransport();

transport.use(async (context, next) => {
  context.userID = USER_ID;
  await next();
});
endpoint.use("connect", async (context, next) => {
  context.member.name = context.session.userID;
  await next();
});
transport.register(endpoint);
// Exchange depends on File: register File before Exchange.
transport.register(new UniverFileEndpoint(fileService));
transport.register(new UniverExchangeEndpoint(exchangeService));

// Seed the demo Unit; if it already exists, this returns "already-exists" instead of creating it or throwing.
await service.createUnitFromData(
  { type: UniverType.UNIVER_SHEET, data: unitData },
  { userID: USER_ID },
);

const app = express();
app.post(
  "/universer-api/authz/-/object/-/batch_allowed",
  express.json(),
  (request, response) => {
    const body = request.body as {
      requests: Array<{ unitID: string; objectID: string; actions: unknown[] }>;
    };
    response.json({
      error: { code: ErrorCode.OK, message: "" },
      objectActions: body.requests.map((item) => ({
        unitID: item.unitID,
        objectID: item.objectID,
        actions: item.actions.map((action) => ({ action, allowed: true })),
      })),
    });
  },
);
app.use(express.static("dist/web"));

const server = createServer(app);
transport.attach(server);

const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 3010);
function onListenError(error: NodeJS.ErrnoException) {
  if (error.code === "EADDRINUSE") {
    console.error(
      `Port ${port} on ${host} is already in use. Stop the other process or run with a different PORT (for example, PORT=${port + 1}).`,
    );
    process.exit(1);
  }
  throw error;
}
server.once("error", onListenError);
server.listen(port, host, () => {
  server.off("error", onListenError);
  console.info(
    `Exchange is running at http://${host}:${port}/?unit=${UNIT_ID}`,
  );
});
