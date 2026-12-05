import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname } from "node:path";
import express from "express";
import { LocaleType, type IWorkbookData } from "@univerjs/core";
import { migrateSQLiteCore, SQLiteDatabaseAdapter } from "@univerjs-pro/collaboration-database-sqlite";
import { UniverCollabEndpoint } from "@univerjs-pro/collaboration-endpoint";
import { SQLiteHistoryDatabaseAdapter } from "@univerjs-pro/collaboration-history-database-sqlite";
import { UniverHistoryEndpoint } from "@univerjs-pro/collaboration-history-endpoint";
import { UniverHistoryService } from "@univerjs-pro/collaboration-history-service";
import { UniverCollabService } from "@univerjs-pro/collaboration-service";
import { createNodeTransport } from "@univerjs-pro/collaboration-transport-node";
import { ErrorCode, UniverType } from "@univerjs/protocol";

const USER_ID = `User-${randomUUID().slice(0, 4)}`;
const UNIT_ID = "history-sheet";
const filename = ".data/collaboration.sqlite";
const unitData: IWorkbookData = {
  id: UNIT_ID,
  rev: 1,
  name: "History Sheet",
  appVersion: "",
  locale: LocaleType.EN_US,
  sheetOrder: ["sheet-1"],
  sheets: {
    "sheet-1": {
      id: "sheet-1",
      name: "Sheet 1",
      rowCount: 100,
      columnCount: 26,
      cellData: { 0: { 0: { v: "Edit, then open History" } } },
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
const historyDatabase = new SQLiteHistoryDatabaseAdapter({
  filename,
});
const historyService = new UniverHistoryService({
  collabService: service,
  dbAdapter: historyDatabase,
  userProvider: {
    async getUsers(userIDs) {
      return userIDs.map((userID) => ({
        userID,
        name: userID,
        avatar: "",
        anonymous: false,
        canBindAnonymous: false,
        phone: "",
        email: "",
        createTimestamp: 0,
      }));
    },
  },
});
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
transport.register(new UniverHistoryEndpoint(historyService));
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
    `History is running at http://${host}:${port}/?unit=${UNIT_ID}`,
  );
});
