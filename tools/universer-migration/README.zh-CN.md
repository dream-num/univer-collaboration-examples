# Universer 数据迁移

[English](./README.md) | 简体中文

从 Universer 切换到 Univer Collaboration SDK 时，可以用这个工具迁移已有文档和编辑历史。
直接使用 SDK 的新项目无需迁移。

工具直接读写 PostgreSQL 和 S3 兼容存储，源端只需授予读取权限。
迁移期间两端都要停写，无需启动协同服务或提供服务令牌。

## 适用范围

- 源端为 **Universer 1.7.0**。旧版本请先完成数据库升级。
- 目标端为 **Univer Collaboration SDK 1.7.0**，版本固定在 [`package.json`](./package.json) 中。
- 两端均使用 PostgreSQL 和 S3 兼容存储。仅支持未加密的源数据，每个文件对应一个存储对象。
- 运行工具需要 Node.js 24 及以上版本和 pnpm。

## 迁移了什么

| 数据 | 处理方式 |
| --- | --- |
| 文档（Sheet、Doc、Slide、Board、Base、PDF） | 保留文档 ID、快照和修改记录，以及修订号、作者和时间。文档创建者为空时使用 `universer-migration` |
| 单元格数据 | 写入目标存储桶，块 ID 加上 `universer` 前缀 |
| 通过 UUID 引用的图片和 Base 附件、PDF 引用的文件 | 在 SDK 中登记原文件 ID 和对象键，文件仍存放在源桶 |
| 评论 | 保留未删除的评论、作者、时间和解决状态 |
| 回收站中的文档 | 保留回收站状态和删除时间 |
| 已永久删除的文档 | 将 ID 列入结果文件，请勿复用这些 ID |
| 历史索引、未引用的文件 | 不迁移 |
| 权限、协作者 | 由业务系统继续提供 |

## 迁移前的准备

1. 等待永久删除任务完成，停止两端写入，备份 Universer 的数据库和存储桶。给迁移账号授予源库和源桶的只读权限。
2. 准备空的目标数据库，允许迁移账号创建 `collaboration` schema 和表、读写数据。首次迁移时工具会自动建表。
3. 为单元格数据准备独立的目标桶，允许读取对象和条件写入（`If-None-Match: *`）。
   SDK 的 `PostgresS3DatabaseAdapter` 应使用相同的目标桶和 `s3.prefix`。

**SDK 文件服务应继续使用 Universer 的存储桶。** 切换后请保留源桶，停用旧系统的文件清理任务，
否则文档中的图片和附件可能无法访问。

## 使用

在仓库根目录安装依赖。下面以 MinIO 为例，数据库地址和凭据请替换为实际配置。

```bash
pnpm install --frozen-lockfile
cd tools/universer-migration

export UNIVERSER_DATABASE_URL='postgres://reader:password@source:5432/univer'
export UNIVERSER_S3_ENDPOINT='http://minio:9000'
export UNIVERSER_S3_BUCKET='univer'
export UNIVERSER_S3_PATH_STYLE=true

export TARGET_DATABASE_URL='postgres://writer:password@target:5432/collaboration'
export TARGET_S3_ENDPOINT='http://minio:9000'
export TARGET_S3_BUCKET='collaboration'
export TARGET_S3_PATH_STYLE=true
# 仅当 SDK 的 s3.prefix 也为 blocks 时设置，首尾不加斜杠
export TARGET_BLOCK_PREFIX='blocks'
```

所有 `S3_*` 配置项都要加上源端的 `UNIVERSER_` 或目标端的 `TARGET_` 前缀。
`UNIVERSER_S3_REGION` 和 `TARGET_S3_REGION` 默认为 `us-east-1`。路径式寻址默认关闭。
使用 AWS 默认端点时可省略端点配置。两端默认使用 AWS SDK 凭据链，也可分别设置带前缀的
`S3_ACCESS_KEY_ID` 和 `S3_SECRET_ACCESS_KEY`。

先检查源数据和引用文件。预检不会连接目标端。

```bash
pnpm migrate --dry-run --manifest check.jsonl
```

预检通过后执行全量迁移。

```bash
pnpm migrate --manifest migration.jsonl
```

| 参数 | 说明 |
| --- | --- |
| `--dry-run` | 只检查源数据和引用文件 |
| `--unit <id>` | 只处理指定文档，可重复使用。省略时处理全部文档 |
| `--manifest <path>` | 结果文件路径，默认为 `universer-migration-manifest.jsonl` |

## 结果文件

工具按文档逐个迁移，向结果文件追加记录，每行是一个 JSON 对象。建议每次运行使用新文件。

- `kind: "unit"` 记录一份文档的 `unitID` 和 `status`。`checked` 表示预检通过，`migrated` 表示迁移已提交，
  `failed` 表示失败，原因见 `error`。
- `kind: "hard-deleted"` 列出源库中所有已永久删除的文档 ID，即使只指定了部分文档也会列出全部 ID。

全部成功时退出码为 0。部分文档失败时，工具会继续处理其余文档，最后以 1 退出。配置错误或批次中断时退出码为 2。

## 重试和切换

全量迁移要求目标为空。**工具不会覆盖已有文档。** 如果个别文档失败，请保持两端停写，
根据 `error` 修复问题后，只重试未完成的文档。

```bash
pnpm migrate --unit '<id-1>' --unit '<id-2>' --manifest retry.jsonl
```

- 如果文档引用了临时导入导出文件，或不同文件 ID 指向同一对象，预检会失败。请先修正源端引用，避免 SDK 清理文件时误删对象。
- 数据库回滚后，目标桶中可能留有已写入的单元格块。重试时工具只复用内容完全一致的块。
- 如果进程在提交后、写入结果文件前退出，请对照源库 `universer.unit` 和目标库 `collaboration.units` 核对文档 ID。

切换前，请确认文档 ID 和回收站状态一致，抽查几份文档及其附件能否正常读取，并配置好访问权限。

## 测试

在工具目录运行 `pnpm test`。要同时运行存储集成测试，请准备一次性的 PostgreSQL 数据库和 MinIO 桶，
设置 `MIGRATION_TEST_DATABASE_URL`、`MIGRATION_TEST_S3_ENDPOINT`、`MIGRATION_TEST_S3_BUCKET` 和 AWS SDK 凭据。
测试会留下样本数据。
