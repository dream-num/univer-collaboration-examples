import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname } from "node:path";
import express from "express";
import Database from "libsql";
import { LocaleType, type IWorkbookData } from "@univerjs/core";
import { SQLiteCommentDatabaseAdapter } from "@univerjs-pro/collaboration-comment-database-sqlite";
import { UniverCommentEndpoint } from "@univerjs-pro/collaboration-comment-endpoint";
import { UniverCommentService } from "@univerjs-pro/collaboration-comment-service";
import { migrateSQLiteCore, SQLiteDatabaseAdapter } from "@univerjs-pro/collaboration-database-sqlite";
import { UniverCollabEndpoint } from "@univerjs-pro/collaboration-endpoint";
import { SQLiteHistoryDatabaseAdapter } from "@univerjs-pro/collaboration-history-database-sqlite";
import { UniverHistoryEndpoint } from "@univerjs-pro/collaboration-history-endpoint";
import { UniverHistoryService } from "@univerjs-pro/collaboration-history-service";
import { CollabError, isCommentOnlyChangeset, UniverCollabService } from "@univerjs-pro/collaboration-service";
import { createNodeTransport } from "@univerjs-pro/collaboration-transport-node";
import { UnitAction, UniverType } from "@univerjs/protocol";
import { createAclRepository, initializeAclSchema } from "./acl-repository";
import { AclService, AuthzError } from "./acl-service";
import { createAuthzRouter } from "./authz-routes";
import { isUnitActionAllowed, UNIT_ID, UNIT_NAME } from "./permissions";
import { currentUser, signIn, signOut, users } from "./users";

const filename = process.env.DATABASE_PATH ?? ".data/collaboration.sqlite";

const unitData: IWorkbookData = {
  id: UNIT_ID,
  rev: 1,
  name: UNIT_NAME,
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
        0: { 0: { v: "Item" }, 1: { v: "Budget" } },
        1: { 0: { v: "Design" }, 1: { v: 2400 } },
        2: { 0: { v: "Engineering" }, 1: { v: 6800 } },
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
// Turn on permission analysis. The Service analyzes the permission points the
// submitted changeset needs and exposes them on commitChangeset, before the
// adapter writes, for the application to check.
// With the flag off, or when a submission has no object-level requirement,
// requiredUnitPermissions is an empty array. The loop does not reject the edit.
// File-level read, JOIN, and submit hooks still run.
const service = new UniverCollabService({ dbAdapter: database, enableUnitPermissionAnalysis: true });
const endpoint = new UniverCollabEndpoint(service);
const userProvider = {
  async getUsers(userIDs: readonly string[]) {
    return userIDs.map((userID) => {
      const user = users.find((item) => item.userId === userID);
      return {
        userID,
        name: user?.username ?? userID,
        avatar: user?.avatar ?? "",
        anonymous: false,
        canBindAnonymous: false,
        phone: "",
        email: "",
        createTimestamp: 0,
      };
    });
  },
};
const commentService = new UniverCommentService({
  database: new SQLiteCommentDatabaseAdapter({ filename }),
  userProvider,
});
const historyService = new UniverHistoryService({
  collabService: service,
  dbAdapter: new SQLiteHistoryDatabaseAdapter({ filename }),
  userProvider,
});
const transport = createNodeTransport();

// The ACL lives in the application's own database, next to the collaboration data.
const aclDatabase = new Database(filename);
aclDatabase.pragma("foreign_keys = ON");
// The SDK adapters sharing this file wait up to 5 s for write locks; do the same instead of failing with SQLITE_BUSY.
aclDatabase.pragma("busy_timeout = 5000");
initializeAclSchema(aclDatabase);
const aclService = new AclService(createAclRepository(aclDatabase));

// Transport identifies the user; Endpoint sets the member profile.
transport.use(async (context, next) => {
  const user = currentUser(context.incomingMessage);
  if (!user) {
    context.response.statusCode = 401;
    context.response.end("Sign in first");
    return;
  }
  context.userID = user.userId;
  await next();
});
endpoint.use("connect", async (context, next) => {
  const user = users.find((user) => user.userId === context.session.userID)!;
  context.member.name = user.username;
  context.member.avatar = user.avatar;
  await next();
});

// Unit-level gates: who may read or edit the document at all.
service.use("readUnitData", async (context, next) => {
  if (!isUnitActionAllowed(context.userID, context.request.unitID, UnitAction.View))
    throw new CollabError("PERMISSION_DENIED", "Cannot read this Unit");
  await next();
});
service.use("submitChangeset", async (context, next) => {
  // A changeset made only of comment mutations needs Comment, not Edit, so viewers can comment.
  const action = isCommentOnlyChangeset(context.request.changeset) ? UnitAction.Comment : UnitAction.Edit;
  if (!isUnitActionAllowed(context.userID, context.request.changeset.unitID, action))
    throw new CollabError("PERMISSION_DENIED", `Needs ${UnitAction[action]} on this Unit`);
  await next();
});
endpoint.use("joinUnit", async (context, next) => {
  if (!isUnitActionAllowed(context.session.userID, context.unitID, UnitAction.View))
    throw new CollabError("PERMISSION_DENIED", "Cannot join this Unit");
  await next();
});

// Object-level enforcement. Requirements are collected while the aligned changeset
// is applied, then handed to commitChangeset before the adapter persists it.
// Requirements are AND-ed — a single denial rejects the whole changeset.
// For Worksheet and SelectRange the objectID is the protection rule's permissionId,
// not a worksheet ID or range address; the Service has already validated the binding.
service.use("commitChangeset", async (context, next) => {
  for (const requirement of context.requiredUnitPermissions) {
    const granted = aclService.isObjectActionAllowed(context.userID, {
      unitID: requirement.unitID,
      objectID: requirement.objectID,
      objectType: requirement.objectType,
      action: requirement.action,
    });
    if (!granted) {
      throw new CollabError(
        "PERMISSION_DENIED",
        `Needs ${UnitAction[requirement.action]} on protected object ${requirement.objectID}`,
      );
    }
  }
  await next();
});

// After a commit, an application can activate pending permission objects or mark
// deleted ones using event.requiredUnitPermissions. Never garbage-collect an ACL from
// a single commit: undo/redo and history restore can reference the permissionId again.
service.on("changesetCommitted", (event) => {
  if (event.requiredUnitPermissions.length > 0) {
    console.info(
      `Committed changeset r${event.changeset.revision} touching ${event.requiredUnitPermissions.length} protected object(s)`,
    );
  }
});

// Main Endpoint first: the Transport disposes in reverse order, so Comment is released before its roomHost.
transport.register(endpoint);
transport.register(new UniverCommentEndpoint({ service: commentService, roomHost: endpoint }));
transport.register(new UniverHistoryEndpoint(historyService));
// Seed the demo Unit; if it already exists, this returns "already-exists" instead of creating it or throwing.
await service.createUnitFromData(
  { type: UniverType.UNIVER_SHEET, data: unitData },
  { userID: "user-alice" },
);

function requireUser(request: express.Request, response: express.Response) {
  const user = currentUser(request);
  if (!user) {
    response.sendStatus(401);
    return undefined;
  }
  return user;
}

const app = express();
app.post("/login/:username", (request, response) => {
  const user = users.find((user) => user.username === request.params.username);
  if (!user) return void response.sendStatus(404);
  signIn(request, response, user);
  response.redirect(303, `/?unit=${UNIT_ID}`);
});
app.post("/logout", (request, response) => {
  signOut(request, response);
  response.redirect(303, "/");
});
app.get("/universer-api/demo/me", (request, response) => {
  const user = currentUser(request);
  if (!user) return void response.sendStatus(401);
  response.json(user);
});
// The client permission panel talks to these routes through the configured authzUrl.
app.use(
  "/universer-api/authz",
  express.json({ limit: "64kb" }),
  createAuthzRouter({ service: aclService, requireUser }),
);
app.use(
  (error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    if (error instanceof AuthzError) {
      response.status(error.status).json({ code: error.code, message: error.message });
      return;
    }
    console.error(error);
    response.status(500).json({ code: "INTERNAL_ERROR" });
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
    `Object Permissions is running at http://${host}:${port}/?unit=${UNIT_ID}`,
  );
});
