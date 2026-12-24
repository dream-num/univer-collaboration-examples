# 多节点部署

[English](./README.md) | 简体中文

在 Nginx 后运行多节点协同与导入导出：两个协同节点、两个导入导出节点和两个独立 **Exchange Worker**，共用 PostgreSQL 与 S3 存储，并分别使用 Redis（协同）与 RabbitMQ（导入导出队列）。

部署选型与架构说明见[部署指引](https://docs.univer.ai/zh-CN/server/deployment)与[Office 导入导出](https://docs.univer.ai/zh-CN/server/collaboration/extensions/exchange#scaling)。

## 运行示例

准备 Docker、Docker Compose 和覆盖两个协同节点的[许可证](https://docs.univer.ai/zh-CN/server/collaboration/license#nodes)，在仓库根目录执行：

```bash
export UNIVER_LICENSE="$(cat license.txt)"
export UNIVER_LICENSE_KEY="$(cat licenseKey.txt)"
docker compose -f examples/multi-node/compose.yaml up --build --force-recreate
```

也可以运行 `pnpm example:multi-node`。

打开 <http://127.0.0.1:3010/>：

1. 点击 **New Sheet** 创建文档，侧栏显示它分配到的协同节点（`node-a` 或 `node-b`）。
2. 复制完整 URL 到另一个标签页，编辑同一份 Sheet 验证实时同步；再新建几份文档可观察不同文档分配到 `node-a` 与 `node-b`。
3. 在工具栏点击 **Import** 上传 `.xlsx` / `.csv`，再点击 **Export XLSX** 或 **Export CSV**，验证独立导入导出节点与 Worker 异步转换。

可选打开 RabbitMQ 管理台 <http://127.0.0.1:15672/>（`univer` / `univer`）查看 `univer.exchange.jobs` 与死信队列 `univer.exchange.jobs.dlq`。默认端口可通过 `GATEWAY_PORT` 和 `RABBITMQ_UI_PORT` 覆盖。

```bash
# 查看日志
docker compose -f examples/multi-node/compose.yaml logs -f node-a node-b exchange-a exchange-b worker-1 worker-2

# 停止服务（加 --volumes 清空演示数据）
docker compose -f examples/multi-node/compose.yaml down
```

## 部署结构

```mermaid
flowchart LR
    Browser["浏览器"] --> Gateway["网关（Nginx）"]
    subgraph collab["协同节点"]
        A["node-a"]
        B["node-b"]
    end
    subgraph exchange["导入导出节点"]
        EA["exchange-a"]
        EB["exchange-b"]
    end
    subgraph workers["Exchange Worker"]
        W1["worker-1"]
        W2["worker-2"]
    end
    subgraph storage["共享存储"]
        DB[("PostgreSQL<br/>元数据 · 变更集 · 任务表")]
        S3[("S3（RustFS）<br/>Sheet block · 文件对象")]
    end
    Gateway -->|"协同请求"| collab
    Gateway -->|"导入导出 / 文件请求"| exchange
    collab --- Redis[("Redis<br/>pub/sub · 票据")]
    collab --> storage
    exchange -->|"Publisher Confirms"| MQ[("RabbitMQ<br/>持久化队列 · DLQ")]
    MQ -->|"prefetch = 1"| workers
    exchange --> storage
    workers --> storage
```

| 组件 | 源码 / 配置 | 职责 |
| --- | --- | --- |
| 协同节点（`node-a`、`node-b`） | [`server/collab-node/index.ts`](./server/collab-node/index.ts) | 实时协同（WebSocket 与 OT 提交）、文档列表与前端页面 |
| 导入导出节点（`exchange-a`、`exchange-b`） | [`server/exchange-node/index.ts`](./server/exchange-node/index.ts) | 无状态 HTTP 受理（File 上传/下载代理与分离模式 Exchange 任务入队） |
| Exchange Worker（`worker-1`、`worker-2`） | [`server/exchange-worker/index.ts`](./server/exchange-worker/index.ts) | 后台单并发消费 RabbitMQ，通过 `ExchangeJobRunner` 执行格式转换 |
| 共享存储（PostgreSQL + S3） | [`schema.sql`](./schema.sql)、[`server/shared/`](./server/shared) | PostgreSQL 存协同元数据、文件元数据与任务表；S3（RustFS）分前缀存 Sheet block 与文件对象 |
| Redis / RabbitMQ | [`compose.yaml`](./compose.yaml) | Redis 专用于协同 `pub/sub` 与会话票据；RabbitMQ 专用于持久化转换任务队列 |
| 网关（Nginx） | [`nginx.conf`](./nginx.conf) | 按路径分流协同与导入导出流量，并按 `unitID` 固定同一文档的协同会话 |

## 关键配置

### 1. 网关路由

[`nginx.conf`](./nginx.conf) 将协同会话固定到同一节点，其余请求按轮询分发：

| 请求 | 目标上游与策略 |
| --- | --- |
| WebSocket `/universer-api/comb/connect`、协同提交 `new_changes` | 协同节点，按 `unit` / `unitID` 一致性哈希 |
| ticket、snapshot、block、fetchmissing、页面与 `/api/units` | 协同节点，轮询 |
| File 上传 `/universer-api/stream/file/*` | 导入导出节点，轮询（`client_max_body_size 50m`） |
| File `/universer-api/file/*`、Exchange `/universer-api/exchange/*` | 导入导出节点，轮询 |

[`web/main.ts`](./web/main.ts) 在 WebSocket URL 附带 `unit` 参数以匹配哈希键，导出前先调用 `univerAPI.getCollaboration().flush(unitID)` 确保最新改动已落库。

### 2. 存储与队列要点

- **PostgreSQL + S3**：协同节点与 Worker 使用 `@univerjs-pro/collaboration-database-postgres-s3` 将 Sheet block 存入 S3（`collaboration/blocks/`）；File Service 将图片与导出产物存入 S3（`files/`）。[`schema.sql`](./schema.sql) 在 PostgreSQL 首次初始化时执行一次，生产环境请用迁移工具管理。
- **任务存储与队列**：[`exchange-store.ts`](./server/shared/exchange-store.ts) 实现 `IExchangeTaskStore` 的 6 个方法（含原子 CAS 状态流转）；[`exchange-queue.ts`](./server/shared/exchange-queue.ts) 使用 RabbitMQ 持久化队列、Publisher Confirms、`prefetch = 1`、手动确认与死信队列（DLQ），配合 [`exchange-worker/index.ts`](./server/exchange-worker/index.ts) 在 `SIGTERM` 时排空在途任务后关闭通道。
- **中间件替换**：生产环境可将 RustFS 替换为 AWS S3 / OSS / R2，将 RabbitMQ 替换为集群 Quorum Queue、云托管队列（如 AWS SQS）或独立持久化 Redis + BullMQ。

### 3. 许可证

所有协同节点与 Exchange Worker 读取同一份许可证（`UNIVER_LICENSE` 和 `UNIVER_LICENSE_KEY`）；构建镜像时 `UNIVER_LICENSE` 同时写入浏览器产物：

- **协同节点**：许可证须覆盖运行中的协同节点数（本例为 2）；单节点许可证配合 `pubSub` 启动时会以 `LICENSE_POLICY_INVALID` 停止。
- **Exchange Worker**：使用同一份许可证供 `@univerjs-pro/exchange-node` 校验导出授权。
- **导入导出节点**：仅承载 HTTP 受理与文件转发，按需水平扩缩容。

## 示例范围

- 节点拓扑固定，用于演示三层水平扩展结构，不包含自动故障接管。
- 使用固定用户与演示权限，仅覆盖 Sheet 协同与导入导出；生产接入请替换为真实认证、ACL 与高可用基础设施集群。
