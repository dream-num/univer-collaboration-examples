# Multi-node deployment

English | [简体中文](./README.zh-CN.md)

Run multiple collaboration server nodes behind one gateway together with independent **Exchange Worker** processes. All nodes share one PostgreSQL database, one S3-compatible object store, and one Redis instance:

- **Multi-node collaboration**: Redis relays room updates and stores session tickets via `@univerjs-pro/collaboration-cluster-redis`.
- **Shared file storage**: `@univerjs-pro/collaboration-file-database-postgres` and `@univerjs-pro/collaboration-file-blob-s3` store file metadata in PostgreSQL and file blobs in S3-compatible storage.
- **Decoupled Exchange execution**: the HTTP nodes run `UniverExchangeService` in dispatched mode (validating, authorizing, persisting `pending` tasks in PostgreSQL, and pushing JSON jobs to Redis), while standalone `ExchangeJobRunner` Worker processes consume the queue and run conversions.

This example runs two server nodes (`node-a`, `node-b`), two independent Exchange Workers (`worker-1`, `worker-2`), PostgreSQL, Redis, RustFS (S3-compatible object storage), and Nginx with Docker Compose. You can create Sheets, edit collaboratively across nodes, and import/export XLSX and CSV through the independent Workers.

## Deployment

```mermaid
flowchart LR
    Browser --> Gateway["Gateway (Nginx)"]
    subgraph nodes["Server nodes (Collab + File + Exchange intake)"]
        A["node-a"]
        B["node-b"]
    end
    Gateway --> A
    Gateway --> B
    subgraph workers["Independent Exchange Workers"]
        W1["worker-1"]
        W2["worker-2"]
    end
    subgraph shared["Shared by every node"]
        Redis[("Redis<br/>pub/sub · tickets · queue")]
        DB[("PostgreSQL<br/>collab · files · exchange_tasks")]
        S3[("S3 (RustFS)<br/>file blobs")]
    end
    A --- Redis
    B --- Redis
    A --> DB
    B --> DB
    A --> S3
    B --> S3
    Redis -->|"BRPOP"| W1
    Redis -->|"BRPOP"| W2
    W1 --> DB
    W2 --> DB
    W1 --> S3
    W2 --> S3
```

- **Server nodes (`node-a`, `node-b`)** run [`server/main.ts`](./server/main.ts), serving real-time collaboration, File Endpoint, and decoupled Exchange Service (intake and dispatch only, without running native conversions in-process).
- **Independent Exchange Workers (`worker-1`, `worker-2`)** reuse the same container image to run [`server/worker.ts`](./server/worker.ts). Each Worker consumes the Redis queue at `concurrency = 1`, runs conversions via `ExchangeJobRunner` with lease heartbeats, reads/writes PostgreSQL and S3, exposes no HTTP port, and does not count against the collaboration node limit.
- **PostgreSQL** initializes core collaboration tables, `collaboration.files` (File metadata), and `collaboration.exchange_tasks` once via [`schema.sql`](./schema.sql). Startup code only verifies the tables and schema versions; manage schema migrations separately in production.
- **S3-compatible object storage** uses `rustfs/rustfs:1.1.0` in Compose, wired through `@univerjs-pro/collaboration-file-blob-s3` in [`server/storage.ts`](./server/storage.ts) (swap the endpoint/credentials for AWS S3, OSS, or R2 in production; omitting `directUrl` proxies downloads through the File Endpoint so the storage port stays internal).
- **Redis** (6.2+) carries collaboration pub/sub, session tickets, and the `univer:exchange:jobs` list queue (in production, use HA Redis or swap the queue for BullMQ, SQS, or RabbitMQ).
- **Gateway** pins a document's WebSocket and collaboration submissions to one server node while round-robining everything else (including File and Exchange routes, with no sticky routing).

## Set up collaboration nodes and Exchange Workers

### 1. Multi-node collaboration with Redis

[`server/main.ts`](./server/main.ts) creates a command client and a duplicate subscriber client, builds both cluster adapters, and passes them to `UniverCollabEndpoint`:

```ts
const redis = createClient({ url: redisURL });
const redisSubscriber = redis.duplicate();
await Promise.all([redis.connect(), redisSubscriber.connect()]);
const pubSub = new RedisPubSubAdapter({ pubClient: redis, subClient: redisSubscriber });
const ticketStore = new RedisSessionTicketStore({ client: redis });
const endpoint = new UniverCollabEndpoint(service, { pubSub, ticketStore });
```

`ioredis` and Redis Cluster are also supported; see the `@univerjs-pro/collaboration-cluster-redis` README.

### 2. PostgreSQL + S3 shared storage and decoupled Exchange

[`server/storage.ts`](./server/storage.ts) wires the shared File and task persistence used by both server nodes and Workers:

- File storage: `PostgresFileDatabaseAdapter` + `S3FileBlobStore`.
- Task store: [`server/exchange-store.ts`](./server/exchange-store.ts) provides a reference `PostgresExchangeTaskStore` implementing the 6 atomic CAS methods of `IExchangeTaskStore`.
- Queue dispatch and consumption: [`server/exchange-queue.ts`](./server/exchange-queue.ts) bridges server nodes and Workers using Redis `LPUSH` / `BRPOP`.

Server nodes configure `UniverExchangeService` without `collabService`, and pass the imported filename as plain JSON in `context.customData.importName`:

```ts
const exchangeService = new UniverExchangeService({
  fileService: storage.fileService,
  taskStore: storage.taskStore,
  dispatcher: new RedisExchangeJobDispatcher(redis),
});
```

Independent Workers ([`server/worker.ts`](./server/worker.ts)) create an `ExchangeJobRunner`, read the cross-process `customData.importName` in `createUnit` middleware to name imported Units, and drain cleanly on `SIGTERM`:

```ts
const runner = new ExchangeJobRunner({
  collabService,
  fileService: storage.fileService,
  taskStore: storage.taskStore,
  workerID: WORKER_ID,
});

const consumer = startExchangeJobConsumer(redis, runner, WORKER_ID);

process.once("SIGTERM", async () => {
  await consumer.stop();
  await runner.dispose({ timeoutMs: 30_000 });
});
```

### 3. License

Every server node and Worker reads the same License from `UNIVER_LICENSE` and `UNIVER_LICENSE_KEY`. The License must cover the running collaboration nodes (two in this example); starting with `pubSub` under a single-node License fails with `LICENSE_POLICY_INVALID`. Independent Workers do not instantiate `UniverCollabEndpoint` and do not count toward the collaboration node limit.

## Configure the gateway

[`nginx.conf`](./nginx.conf) hashes by document `unitID` only for WebSockets and collaboration submissions, and round-robins all other requests:

| Request | Distribution |
| --- | --- |
| WebSocket `/universer-api/comb/connect` | Consistent hashing by query `unit` |
| Collaboration submission `new_changes` | Consistent hashing by path `unitID` |
| Ticket, snapshot, block, fetchmissing | Round robin |
| File upload / sign-url / download, Exchange import / export / task polling | Round robin (no sticky routing) |
| Pages, file creation and listing, authorization | Round robin |

[`web/main.ts`](./web/main.ts) attaches the `unit` query parameter to the WebSocket URL and registers `UniverExchangeClientPlugin` and `UniverSheetsExchangeClientPlugin`. Before exporting, it calls `await univerAPI.getCollaboration().flush(unitID)` so recent edits are persisted before the Worker reads the document.

## Run the example

Install Docker with Docker Compose and prepare a License covering two nodes. From the repository root:

```bash
export UNIVER_LICENSE="$(cat license.txt)"
export UNIVER_LICENSE_KEY="$(cat licenseKey.txt)"
```

```bash
docker compose -f examples/multi-node/compose.yaml up --build --force-recreate
```

Alternatively, run `pnpm example:multi-node`. Dependencies and builds run inside the containers.

Compose stores PostgreSQL and S3 data in the `collaboration-data-v2` and `s3-data-v1` volumes. On first startup, PostgreSQL initializes tables from `schema.sql`.

Open <http://127.0.0.1:3010/>:

1. Click **New Sheet** to create a document. The sidebar shows its assigned collaboration node (`node-a` or `node-b`).
2. Copy the full URL into another tab and edit the same Sheet to verify cross-node synchronization.
3. Click **Import** in the toolbar to upload an `.xlsx` or `.csv` file: either server node accepts and enqueues the task, `worker-1` or `worker-2` converts it (storing embedded images in S3) and creates the new Unit, and the page redirects to it.
4. Click **Export XLSX** or **Export CSV** to verify Worker export and proxied S3 download.

Set `GATEWAY_PORT` to override the default port `3010`.

## Scope

- The node topology is fixed: Nginx does not retry requests across nodes, and the example does not provide automatic failover.
- Uses a fixed user and demo permissions covering Sheet collaboration and import/export; replace with real authentication, ACL middleware, HA queues, and production object storage before deploying.

## Logs and shutdown

```bash
# View server node and Exchange Worker logs
docker compose -f examples/multi-node/compose.yaml logs -f node-a node-b worker-1 worker-2

# Stop services and preserve data
docker compose -f examples/multi-node/compose.yaml down
```

Add `--volumes` to the stop command to erase the demo data.
