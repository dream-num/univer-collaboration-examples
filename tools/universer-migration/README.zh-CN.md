# 从 Universer 1.7.0 离线迁移到 Collaboration SDK 1.7.0

[English](./README.md) | 简体中文

本工具直接读取 Universer 的 PostgreSQL 和 S3，写入 Collaboration SDK 的 PostgreSQL + S3 存储。
只支持这两个版本、未加密的源数据和单对象文件。迁移期间两端都要停写，无需启动服务或提供服务令牌。

工具迁移 Sheet、Base、Doc、Slide、Board 和 PDF 的快照、编辑记录、未删除评论、引用文件和回收站状态。
权限、协作者、历史索引和未引用文件不在迁移范围内。上线前请配置访问权限。

## 迁移前

1. 完成 Universer 1.7.0 的数据库升级和正在执行的永久删除任务。停止写入，备份数据库和存储桶，
   给迁移账号授予源库和源桶的只读权限。
2. 准备一个空的目标数据库和独立的 Sheet 块存储桶。账号需要在目标数据库中创建
   `collaboration` schema 和表的权限，以及数据库和目标对象的读写权限。
   目标桶必须支持条件写入 `If-None-Match: *`。首次写入时，工具通过 SDK 数据库 Adapter 初始化表结构。
3. 确定上线时的存储配置。SDK 的 `PostgresS3DatabaseAdapter` 必须使用与迁移工具相同的目标桶和
   `s3.prefix`。**文件服务继续使用源桶**，图片和 PDF 等引用文件只登记原文件 ID 和对象键，不复制。
   切换后保留这个桶，停用旧系统的清理任务。SDK 会清理过期的导入导出文件，删除文件时也会删除对应对象。
   工具会拒绝引用临时导入导出文件或不同文件 ID 共用对象的 Unit。请在源端处理这些引用后再重试。

## 执行

使用 Node.js 24 及以上版本和 pnpm。在仓库根目录安装依赖。下面的示例使用 MinIO，凭据请通过环境注入。

```sh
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

pnpm migrate --dry-run --manifest check.jsonl
```

所有 `S3_*` 配置项都需要加前缀，源端用 `UNIVERSER_`，目标端用 `TARGET_`。
例如 `UNIVERSER_S3_REGION` 和 `TARGET_S3_REGION` 均默认为 `us-east-1`。
路径式寻址默认关闭。使用 AWS 默认端点时可省略端点配置。
密钥使用带前缀的 `S3_ACCESS_KEY_ID` 和 `S3_SECRET_ACCESS_KEY` 成对设置，省略时使用 AWS SDK 默认凭据链。

预检会读取源数据、执行转换并检查引用文件，不连接目标端。确认预检没有失败后执行全量迁移。

```sh
pnpm migrate --manifest migration.jsonl
```

## 核对结果和重试

工具逐个处理 Unit，按完成顺序向 JSONL 文件追加结果。每次运行用一个新文件，便于核对。
`hard-deleted` 行列出全库已永久删除的 ID，请在业务侧保留这些 ID。每个 `unit` 行包含 ID 和状态。
`checked` 表示通过预检，`migrated` 表示已提交，`failed` 的 `error` 字段说明原因。
全部成功时退出码为 0，有 Unit 失败时为 1，配置或批次中断时为 2。

每个 Unit 使用独立的目标事务。先占用 ID，再写入历史、评论和文件登记，逐块写入并读回比对 S3 内容，
最后提交。失败时数据库回滚，S3 可能留下尚未登记的块。重试只复用字节完全一致的对象。
全量迁移要求目标为空。修复错误后，在两端仍停写的情况下只重试未完成的 Unit，已有 ID 会报错。

```sh
pnpm migrate --unit '<id-1>' --unit '<id-2>' --manifest retry.jsonl
```

进程可能在数据库提交后、记录结果前退出。此时对照源端 `universer.unit` 和目标端
`collaboration.units` 核对 ID。确认所有应迁移的 Unit 均已提交、回收站状态一致、能从目标存储读取代表性文档及其文件后再切换。

## 源码审计

| 检查项 | 代码和规则 |
| --- | --- |
| 源端读取 | [PostgreSQL](src/source/universer-database.ts) 对每个 Unit 开启只读事务。Sheet 和 Base 共用工作簿表，Doc、Slide、Board 和 PDF 各有快照表。 |
| 数据转换 | [转换入口](src/conversion/unit.ts) 和 [快照](src/conversion/snapshot-builder.ts) 对照 Universer 1.7.0 的 `SnapshotBizImpl`。资源和块按 `file_id` 区分内联与外置，引用缺失则失败。块 ID 统一加 `universer` 前缀。Unit 创建者为空时，目标 Unit 记录使用 `universer-migration`。 |
| 编辑历史 | [修改记录](src/conversion/changeset-converter.ts) 从修订 1 的快照开始保留全部修订和作者，使用已变换的 mutations，按 SDK 要求重建 baseRev 和空 sid。 |
| 评论与文件 | [评论](src/conversion/unit.ts) 保留未删除的评论，回复沿用根评论的解决状态。[文件](src/conversion/file-references.ts) 识别绘图和 Base 附件的 UUID，以及 PDF 文件引用。 |
| 单个 Unit | [迁移流程](src/unit/migrate-unit.ts) 先读取和转换，再将[写入内容](src/conversion/plan.ts)交给[目标事务](src/target/target-store.ts)和[块存储](src/target/blocks.ts)。软删除的 Unit 保留删除时间。 |
| 批量调度 | [运行入口](src/batch/run-migration.ts) 负责选择 Unit、串行执行、记录失败和释放资源。单个 Unit 失败后继续处理下一个。 |

在工具目录运行 `pnpm test` 检查转换规则。另可用一次性 PostgreSQL 数据库和 MinIO 桶运行
[存储集成测试](test/storage.test.mts)。设置 `MIGRATION_TEST_DATABASE_URL`、`MIGRATION_TEST_S3_ENDPOINT`、
`MIGRATION_TEST_S3_BUCKET` 和 AWS SDK 凭据后再运行 `pnpm test`。测试会留下样本数据。
