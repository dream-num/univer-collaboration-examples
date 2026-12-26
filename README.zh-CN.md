# Univer Collaboration SDK

[English](./README.md) | 简体中文

本仓库提供 Univer Collaboration SDK 的可运行示例和
[Universer 离线迁移工具](./tools/universer-migration/README.zh-CN.md)。公开文档统一维护在
[docs.univer.ai](https://docs.univer.ai/zh-CN/server/collaboration/overview)。

## 从这里开始

1. 按文档站的[快速开始](https://docs.univer.ai/zh-CN/server/collaboration/quick-start)，用两个浏览器
   确认 HTTP、WebSocket 和 OT 主链路。
2. 从下方选择想了解的功能示例，对照最小的前后端源码。
3. 架构、middleware、身份、持久化和生产运行说明统一查阅
   [协同编辑文档](https://docs.univer.ai/zh-CN/server/collaboration/overview)。

## 选择示例

所有示例使用相同的 `web/main.ts + server/main.ts` 最小结构，并且可以独立运行。建议先从
[`quick-start`](./examples/quick-start/README.zh-CN.md) 建立协同主链路，再根据想了解的功能选择其他示例。

| 示例 | 内容 |
| --- | --- |
| [`quick-start`](./examples/quick-start/README.zh-CN.md) | 最小 Sheet 实时协同链路 |
| [`database-adapter`](./examples/database-adapter/README.zh-CN.md) | SQLite 持久化与重启恢复 |
| [`permissions`](./examples/permissions/README.zh-CN.md) | 可信身份与服务端权限边界 |
| [`object-permissions`](./examples/object-permissions/README.zh-CN.md) | 工作表与区域保护，ACL 由应用持有 |
| [`history`](./examples/history/README.zh-CN.md) | 版本历史服务与浏览器入口 |
| [`comments`](./examples/comments/README.zh-CN.md) | Thread Comment 服务与前端入口 |
| [`worktree`](./examples/worktree/README.zh-CN.md) | draft、ready、reopen 和 merge 的完整生命周期 |
| [`file-service`](./examples/file-service/README.zh-CN.md) | 接入 File Service 与 File Endpoint：图片与附件上传到服务端，Unit 数据只记录文件 ID |
| [`exchange`](./examples/exchange/README.zh-CN.md) | 基于 `exchange-node` 的 Sheet 服务端导入导出 |
| [`all-unit`](./examples/all-unit/README.zh-CN.md) | 在一个应用里组合六种 Unit、文件、导入导出、嵌入附件、评论、历史和打印 |
| [`multi-node`](./examples/multi-node/README.zh-CN.md) | 协同节点、独立导入导出节点与独立 Exchange Worker 三层多节点部署，基于 Redis、RabbitMQ、Nginx、PostgreSQL 与 S3；需要多节点许可证 |

## 运行示例

准备 Node.js 24 及以上版本和 pnpm：

```bash
pnpm install
pnpm example:quick-start
```

其他示例使用同样的命令形式：

```bash
pnpm example:database-adapter
pnpm example:permissions
pnpm example:object-permissions
pnpm example:history
pnpm example:comments
pnpm example:worktree
pnpm example:file-service
pnpm example:exchange
pnpm example:all-unit
pnpm example:multi-node
```

### 许可证

已有许可证时，运行前在终端设置两个变量，再执行上面的命令：

```bash
export UNIVER_LICENSE="$(cat license.txt)"
export UNIVER_LICENSE_KEY="$(cat licenseKey.txt)"
```

构建时 `UNIVER_LICENSE` 写入浏览器产物；服务启动时 `UNIVER_LICENSE` 与 `UNIVER_LICENSE_KEY` 一起交给
`UniverCollabService`。两个都不设置时按免费版运行，单个节点支持 3 个协同编辑连接；`multi-node` 需要支持多个节点的许可证。
说明见[许可证](https://docs.univer.ai/zh-CN/server/license)。

示例只承担教学和可复制装配，不包含文件空间或完整办公套件。`file-service`、`exchange`、
`all-unit` 把上传文件放在本地磁盘，不代替生产文件服务；[`file-service`](./examples/file-service/README.zh-CN.md)
说明 Univer 客户端调用的路由和生产环境要改什么。

`quick-start` 为保持最短装配刻意保留 Memory Adapter。其余单节点示例把协同数据写入各自的 `.data/collaboration.sqlite`，服务重启后仍会保留。
`multi-node` 需要 Docker Compose，在容器内构建，三层服务共用 PostgreSQL 与 S3，并配合 Redis 与 RabbitMQ 运行，持久化数据保存在 Docker volume 中。

固定用户、演示授权和本地密钥仅用于教学，不是生产配置。生产接入前请阅读
[身份与权限](https://docs.univer.ai/zh-CN/server/collaboration/identity-and-authorization)、
[Middleware 与 Event](https://docs.univer.ai/zh-CN/server/collaboration/middleware-and-events)和
[Database Adapter](https://docs.univer.ai/zh-CN/server/collaboration/database-adapters)。
