# 多节点部署

[English](./README.md) | 简体中文

在一个网关后面运行多个协同服务节点与独立的 **Exchange Worker** 进程。所有节点共用一个 PostgreSQL 数据库、一个 S3 兼容对象存储和一个 Redis：

- **协同多节点**：Redis 通过 `@univerjs-pro/collaboration-cluster-redis` 传递房间实时消息并保存会话票据；
- **文件存储**：`@univerjs-pro/collaboration-file-database-postgres` 与 `@univerjs-pro/collaboration-file-blob-s3` 负责多节点共享文件元数据与对象内容；
- **导入导出分离执行**：协同节点仅运行分离模式的 `UniverExchangeService`（受理、鉴权、写 PostgreSQL 任务表并推入 Redis 队列），由独立的 `ExchangeJobRunner` Worker 进程消费队列并执行格式转换。

本例用 Docker Compose 运行两个服务节点（`node-a`、`node-b`）、两个独立 Exchange Worker（`worker-1`、`worker-2`）、PostgreSQL、Redis、RustFS（S3 兼容存储）和 Nginx，支持在浏览器中新建 Sheet、多人跨节点协同编辑，以及通过独立 Worker 导入/导出 XLSX 与 CSV。

## 部署结构

```mermaid
flowchart LR
    Browser["浏览器"] --> Gateway["网关（Nginx）"]
    subgraph nodes["服务节点（协同 + File + Exchange 受理）"]
        A["node-a"]
        B["node-b"]
    end
    Gateway --> A
    Gateway --> B
    subgraph workers["独立 Exchange Worker"]
        W1["worker-1"]
        W2["worker-2"]
    end
    subgraph shared["所有节点共用"]
        Redis[("Redis<br/>pub/sub · 票据 · 队列")]
        DB[("PostgreSQL<br/>协同 · 文件元数据 · 任务表")]
        S3[("S3（RustFS）<br/>文件对象")]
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

- **服务节点（`node-a`、`node-b`）**：运行 [`server/main.ts`](./server/main.ts)，承载实时协同、File Endpoint 与分离模式 Exchange Service（只受理并入队，不在进程内执行原生格式转换）。节点可随时增减，无本地任务状态。
- **独立 Exchange Worker（`worker-1`、`worker-2`）**：复用同一镜像运行 [`server/worker.ts`](./server/worker.ts)，每个 Worker 进程以单并发（`concurrency = 1`）消费 Redis 队列，经 `ExchangeJobRunner` 认领任务、续期租约、读写 S3 与 PostgreSQL 并写回终态，不暴露 HTTP，也不占用协同节点许可证名额。
- **PostgreSQL**：通过 [`schema.sql`](./schema.sql) 一次性初始化核心协同表、`collaboration.files`（File 元数据）与 `collaboration.exchange_tasks`（Exchange 任务表）。服务启动时仅校验表和 schema 版本，不在运行时建表；生产环境请用迁移工具管理。
- **S3 兼容对象存储**：Compose 中使用 `rustfs/rustfs:1.1.0` 提供本地 S3 接口，[`server/storage.ts`](./server/storage.ts) 通过 `@univerjs-pro/collaboration-file-blob-s3` 读写对象（生产可替换为 AWS S3、OSS、R2 等；未传 `directUrl` 时下载经 File Endpoint 代理，无需对浏览器暴露存储端口）。
- **Redis**：需 6.2 及以上，同时承载协同 `pub/sub`、会话票据与 `univer:exchange:jobs` 队列（生产可替换为高可用 Redis，或将队列替换为 BullMQ、SQS、RabbitMQ 等）。
- **网关**：把同一文档的 WebSocket 与协同提交固定到同一服务节点，其余路由（含 File 与 Exchange）全部轮询，无需粘性路由。

## 配置协同服务节点与独立 Worker

### 1. 协同多节点与 Redis

[`server/main.ts`](./server/main.ts) 创建命令与订阅两个 Redis 连接，构造协同集群适配器并传给 `UniverCollabEndpoint`：

```ts
const redis = createClient({ url: redisURL });
const redisSubscriber = redis.duplicate();
await Promise.all([redis.connect(), redisSubscriber.connect()]);
const pubSub = new RedisPubSubAdapter({ pubClient: redis, subClient: redisSubscriber });
const ticketStore = new RedisSessionTicketStore({ client: redis });
const endpoint = new UniverCollabEndpoint(service, { pubSub, ticketStore });
```

也支持 `ioredis` 和 Redis Cluster，见 `@univerjs-pro/collaboration-cluster-redis` README。

### 2. PostgreSQL + S3 共享存储与分离式 Exchange

[`server/storage.ts`](./server/storage.ts) 在服务节点与 Worker 之间共享同一份 PG 元数据与 S3 对象存储配置：

- File 适配器：`PostgresFileDatabaseAdapter` + `S3FileBlobStore`；
- 任务存储：[`server/exchange-store.ts`](./server/exchange-store.ts) 提供实现 `IExchangeTaskStore` 6 个原子 CAS 方法的 `PostgresExchangeTaskStore` 参考实现；
- 队列派发与消费：[`server/exchange-queue.ts`](./server/exchange-queue.ts) 使用 Redis `LPUSH` / `BRPOP` 连接服务节点与 Worker。

服务节点组装分离模式 `UniverExchangeService`（不传 `collabService`），并在 `import` middleware 中把上传文件名作为纯 JSON 写入 `context.customData.importName`：

```ts
const exchangeService = new UniverExchangeService({
  fileService: storage.fileService,
  taskStore: storage.taskStore,
  dispatcher: new RedisExchangeJobDispatcher(redis),
});
```

独立 Worker（[`server/worker.ts`](./server/worker.ts)）创建 `ExchangeJobRunner` 逐条执行作业，在 `createUnit` middleware 中读取跨进程传递过来的 `customData.importName` 作为新建 Unit 的名称，并在收到 `SIGTERM` 时优雅排空：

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

### 3. 许可证

每个服务节点与 Worker 从 `UNIVER_LICENSE` 和 `UNIVER_LICENSE_KEY` 读取同一份许可证。协同许可证须覆盖运行中的协同服务节点数（本例为 2）；单节点许可证配合 `pubSub` 启动时，服务节点会以 `LICENSE_POLICY_INVALID` 停止。独立 Worker 不启用 `UniverCollabEndpoint`，不计入协同节点数。

## 配置网关

[`nginx.conf`](./nginx.conf) 按文档 `unitID` 做一致性哈希，仅固定同一文档的 WebSocket 与协同提交，其余全部轮询：

| 请求 | 分配方式 |
| --- | --- |
| WebSocket `/universer-api/comb/connect` | 按 query `unit` 一致性哈希 |
| 协同提交 `new_changes` | 按路径 `unitID` 一致性哈希 |
| ticket、snapshot、block、fetchmissing | 轮询 |
| File 上传 / sign-url / 下载、Exchange 导入 / 导出 / 任务查询 | 轮询（无粘性路由） |
| 页面、文件创建与列表、鉴权 | 轮询 |

[`web/main.ts`](./web/main.ts) 在 WebSocket 地址上附带 `unit` 参数，并注册 `UniverExchangeClientPlugin` 与 `UniverSheetsExchangeClientPlugin`；导出前先调用 `await univerAPI.getCollaboration().flush(unitID)` 确保最新协同改动已落库。

## 运行示例

准备 Docker、Docker Compose 和覆盖两个节点的许可证，在仓库根目录执行：

```bash
export UNIVER_LICENSE="$(cat license.txt)"
export UNIVER_LICENSE_KEY="$(cat licenseKey.txt)"
```

```bash
docker compose -f examples/multi-node/compose.yaml up --build --force-recreate
```

也可以运行 `pnpm example:multi-node`，依赖安装和构建都在容器内完成。

Compose 使用 `collaboration-data-v2` 与 `s3-data-v1` 两个卷保存 PostgreSQL 与对象存储数据，首次启动由 PostgreSQL 自动执行 `schema.sql`。

打开 <http://127.0.0.1:3010/>：

1. 点击 **New Sheet** 创建文档，侧栏会显示它分配到的节点（`node-a` 或 `node-b`）。
2. 把完整 URL 复制到另一个标签页，编辑同一份 Sheet 验证跨节点实时协同。
3. 在工具栏点击 **Import** 上传 `.xlsx` / `.csv` 文件：请求由任意服务节点受理入队、由 `worker-1` 或 `worker-2` 异步转换并写入新 Unit（含内嵌图片存入 S3），完成后自动跳转到新文档。
4. 点击 **Export XLSX** 或 **Export CSV** 验证由独立 Worker 导出、经 S3 代理下载结果文件。

`GATEWAY_PORT` 可修改默认端口 `3010`。

## 示例范围

- 节点拓扑固定：Nginx 不会把请求改发到另一个节点，示例也不提供自动故障接管。
- 使用固定用户和演示权限，只覆盖 Sheet 协同与导入导出；生产环境请替换为真实身份认证、ACL 中间件、高可用队列与对象存储服务。

## 日志与停止

```bash
# 查看协同服务节点与独立 Worker 日志
docker compose -f examples/multi-node/compose.yaml logs -f node-a node-b worker-1 worker-2

# 停止服务，保留数据
docker compose -f examples/multi-node/compose.yaml down
```

需要清空演示数据时，在停止命令中加上 `--volumes`。
