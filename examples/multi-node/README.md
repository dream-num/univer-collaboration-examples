# Multi-node deployment

English | [简体中文](./README.zh-CN.md)

Run multi-node collaboration and import/export behind Nginx: two collaboration nodes, two import/export nodes, and two independent **Exchange Workers**, sharing PostgreSQL and S3 storage with dedicated Redis (collaboration) and RabbitMQ (Exchange job queue).

For topology guidance and production trade-offs, see [Deployment](https://docs.univer.ai/server/deployment) and [Office Import & Export](https://docs.univer.ai/server/collaboration/extensions/exchange#scaling).

## Run the example

Prepare Docker, Docker Compose, and a [License](https://docs.univer.ai/server/collaboration/license#nodes) covering two collaboration nodes. From the repository root:

```bash
export UNIVER_LICENSE="$(cat license.txt)"
export UNIVER_LICENSE_KEY="$(cat licenseKey.txt)"
docker compose -f examples/multi-node/compose.yaml up --build --force-recreate
```

Alternatively, run `pnpm example:multi-node`.

Open <http://127.0.0.1:3010/>:

1. Click **New Sheet** to create a document; the sidebar shows its assigned collaboration node (`node-a` or `node-b`).
2. Copy the full URL into another tab and edit the same Sheet to verify real-time sync; create additional documents to see them distributed across `node-a` and `node-b`.
3. Click **Import** in the toolbar to upload an `.xlsx` / `.csv` file, then **Export XLSX** or **Export CSV** to verify decoupled intake and Worker conversion.

Optionally open the RabbitMQ Management UI at <http://127.0.0.1:15672/> (`univer` / `univer`) to inspect `univer.exchange.jobs` and `univer.exchange.jobs.dlq`. Override default ports with `GATEWAY_PORT` and `RABBITMQ_UI_PORT`.

```bash
# View logs
docker compose -f examples/multi-node/compose.yaml logs -f node-a node-b exchange-a exchange-b worker-1 worker-2

# Stop services (add --volumes to reset demo data)
docker compose -f examples/multi-node/compose.yaml down
```

## Deployment

```mermaid
flowchart LR
    Browser --> Gateway["Gateway (Nginx)"]
    subgraph collab["Collaboration nodes"]
        A["node-a"]
        B["node-b"]
    end
    subgraph exchange["Import/export nodes"]
        EA["exchange-a"]
        EB["exchange-b"]
    end
    subgraph workers["Exchange Workers"]
        W1["worker-1"]
        W2["worker-2"]
    end
    subgraph storage["Shared storage"]
        DB[("PostgreSQL<br/>metadata · changesets · tasks")]
        S3[("S3 (RustFS)<br/>Sheet blocks · file blobs")]
    end
    Gateway -->|"Collaboration"| collab
    Gateway -->|"Import / export & files"| exchange
    collab --- Redis[("Redis<br/>pub/sub · tickets")]
    collab --> storage
    exchange -->|"Publisher Confirms"| MQ[("RabbitMQ<br/>durable queue · DLQ")]
    MQ -->|"prefetch = 1"| workers
    exchange --> storage
    workers --> storage
```

| Component | Source / config | Responsibility |
| --- | --- | --- |
| Collaboration nodes (`node-a`, `node-b`) | [`server/collab-node/index.ts`](./server/collab-node/index.ts) | Real-time collaboration (WebSockets and OT submissions), unit list, and frontend pages |
| Import/export nodes (`exchange-a`, `exchange-b`) | [`server/exchange-node/index.ts`](./server/exchange-node/index.ts) | Stateless HTTP intake (File upload/download proxy and decoupled Exchange dispatch) |
| Exchange Workers (`worker-1`, `worker-2`) | [`server/exchange-worker/index.ts`](./server/exchange-worker/index.ts) | Background `prefetch = 1` RabbitMQ consumers running conversions via `ExchangeJobRunner` |
| Shared storage (PostgreSQL + S3) | [`schema.sql`](./schema.sql), [`server/shared/`](./server/shared) | PostgreSQL stores collaboration metadata, file metadata, and tasks; S3 (RustFS) stores Sheet blocks and file blobs under separate prefixes |
| Redis / RabbitMQ | [`compose.yaml`](./compose.yaml) | Redis is dedicated to collaboration pub/sub and session tickets; RabbitMQ carries durable conversion jobs |
| Gateway (Nginx) | [`nginx.conf`](./nginx.conf) | Splits collaboration and import/export traffic by path and pins each document's collaboration session by `unitID` |

## Key configuration

### 1. Gateway routing

[`nginx.conf`](./nginx.conf) pins collaboration sessions to one node and round-robins all other traffic:

| Request | Upstream and policy |
| --- | --- |
| WebSocket `/universer-api/comb/connect`, submission `new_changes` | Collaboration nodes, consistent hashing by `unit` / `unitID` |
| Ticket, snapshot, block, fetchmissing, pages, and `/api/units` | Collaboration nodes, round robin |
| File uploads `/universer-api/stream/file/*` | Import/export nodes, round robin (`client_max_body_size 50m`) |
| File `/universer-api/file/*`, Exchange `/universer-api/exchange/*` | Import/export nodes, round robin |

[`web/main.ts`](./web/main.ts) appends the `unit` query parameter to match the WebSocket hash key and calls `univerAPI.getCollaboration().flush(unitID)` before exporting so recent edits are persisted.

### 2. Storage and queue notes

- **PostgreSQL + S3**: collaboration nodes and Workers use `@univerjs-pro/collaboration-database-postgres-s3` to offload Sheet blocks to S3 (`collaboration/blocks/`); File Service stores images and exports under `files/`. [`schema.sql`](./schema.sql) runs once on initial PostgreSQL startup; manage schema migrations separately in production.
- **Task store and queue**: [`exchange-store.ts`](./server/shared/exchange-store.ts) implements the 6 methods of `IExchangeTaskStore` (with atomic CAS state transitions); [`exchange-queue.ts`](./server/shared/exchange-queue.ts) uses durable RabbitMQ queues, Publisher Confirms, `prefetch = 1`, manual acks, and a dead-letter queue (DLQ), paired with [`exchange-worker/index.ts`](./server/exchange-worker/index.ts) for graceful `SIGTERM` draining.
- **Production swaps**: replace RustFS with AWS S3, OSS, or R2, and replace single-node RabbitMQ with Quorum Queues, a managed queue (such as AWS SQS), or BullMQ on a dedicated persistent Redis instance.

### 3. License

Collaboration nodes and Exchange Workers read the same License (`UNIVER_LICENSE` and `UNIVER_LICENSE_KEY`); the image build also passes `UNIVER_LICENSE` into the browser bundle:

- **Collaboration nodes**: the License must cover running collaboration nodes (two in this example); starting with `pubSub` under a single-node License fails with `LICENSE_POLICY_INVALID`.
- **Exchange Workers**: use the same License for `@univerjs-pro/exchange-node` export authorization.
- **Import/export nodes**: serve HTTP intake and file proxying only and scale independently.

## Scope

- Fixed node topology demonstrating three-tier horizontal scaling rather than automatic failover.
- Fixed demo user and permissions covering Sheet collaboration and import/export only; replace with real authentication, ACLs, and HA infrastructure clusters in production.
