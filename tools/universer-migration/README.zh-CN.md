# 从 Universer 迁移到 Univer Collaboration SDK

[English](./README.md) | 简体中文

Universer 是 Univer 早期的协同服务端，以 Docker 镜像交付，通过 USIP 接入业务系统。新的协同能力在 Univer
Collaboration SDK 中提供。本工具面向已经在 Universer 中保存了文档、准备改用 SDK 的部署；**直接使用 SDK 的新项目
不需要它。**

本工具将 **Universer 1.7.0** 中的文档和编辑历史离线迁移到 **Univer Collaboration SDK 1.7.0**。
两端都使用 PostgreSQL 和 S3 兼容存储。工具直接访问数据库和存储桶，无需启动协同服务。

## 迁移范围

支持 Sheet、Doc、Slide、Board、Base 和 PDF。源数据须未加密，每个文件对应一个存储对象。

| 数据 | 迁移后 |
| --- | --- |
| 文档和编辑历史 | 保留文档 ID、快照、修改记录、修订号、作者和时间。若创建者为空，则填入 `universer-migration` |
| 单元格 | 数据块写入目标桶 |
| 图片、Base 附件和 PDF 引用的文件 | SDK 按原文件 ID 和对象键读取源桶中的文件。图片和 Base 附件通过 UUID 识别 |
| 评论 | 保留未删除的评论、作者、时间和解决状态 |
| 回收站 | 文档仍在回收站中，删除时间不变 |

权限和协作者仍由业务系统提供。工具不迁移历史索引和未引用的文件。

## 准备数据库和存储桶

如果 Universer 版本较早，先升级到 1.7.0。**从预检到切换，两端都要停止写入。**

1. 等待永久删除任务完成，停写后备份源库和源桶。迁移账号只需读取源库和源桶。
2. 准备一个空的目标数据库。授予迁移账号创建 `collaboration` schema、建表和读写数据的权限。
   工具在首次迁移时自动建表。
3. 为单元格数据准备独立的目标桶，允许读取和条件写入（`If-None-Match: *`）。
   SDK 的 `PostgresS3DatabaseAdapter` 和迁移工具要使用相同的目标桶和对象键前缀。

**SDK 文件服务继续使用源桶。** 工具只登记引用文件，不复制文件内容。切换后请保留源桶，
停用 Universer 的文件清理任务，避免图片和附件失效。

## 配置连接

准备 Node.js 24 或更高版本和 pnpm，在仓库根目录运行以下命令。

```bash
pnpm install --frozen-lockfile
cd tools/universer-migration
```

下面以 MinIO 为例。将连接地址、数据库账号和桶名换成你的配置。

```bash
export UNIVERSER_DATABASE_URL='postgres://reader:password@source:5432/univer'
export UNIVERSER_S3_ENDPOINT='http://minio:9000'
export UNIVERSER_S3_BUCKET='univer'
export UNIVERSER_S3_PATH_STYLE=true

export TARGET_DATABASE_URL='postgres://writer:password@target:5432/collaboration'
export TARGET_S3_ENDPOINT='http://minio:9000'
export TARGET_S3_BUCKET='collaboration'
export TARGET_S3_PATH_STYLE=true
```

如果 SDK 配置了 `s3.prefix`，将 `TARGET_BLOCK_PREFIX` 设为相同的值，首尾不加 `/`。
使用 AWS S3 默认端点时，可以省略对应的 `*_S3_ENDPOINT` 和 `*_S3_PATH_STYLE`。

两端默认使用 `us-east-1` 区域和 AWS SDK 默认凭据链。如需覆盖默认值，请设置下表中的环境变量。
访问密钥 ID 和密钥需成对设置。

| 配置 | 源桶 | 目标桶 |
| --- | --- | --- |
| 区域 | `UNIVERSER_S3_REGION` | `TARGET_S3_REGION` |
| 访问密钥 ID | `UNIVERSER_S3_ACCESS_KEY_ID` | `TARGET_S3_ACCESS_KEY_ID` |
| 访问密钥 | `UNIVERSER_S3_SECRET_ACCESS_KEY` | `TARGET_S3_SECRET_ACCESS_KEY` |

## 检查源数据

```bash
pnpm migrate --dry-run --manifest check.jsonl
```

预检只检查源数据和引用文件，不连接目标端。通过检查的文档标记为 `checked`。
如果文档标记为 `failed`，请查看 `check.jsonl` 中该文档的 `error` 字段，修复后重新预检。
引用的文件缺失、引用临时导入导出文件或不同文件 ID 共用同一对象，都会导致预检失败。

## 迁移全部文档

预检通过后，在同一终端运行以下命令。

```bash
pnpm migrate --manifest migration.jsonl
```

下面的示例中，两份文档迁移成功，另有一份文档已永久删除。

```text
budget-2026 migrated
meeting-notes migrated
Units: 2, failed: 0, reserved IDs: 1. Manifest: migration.jsonl
```

`--manifest` 指定结果文件，默认为 `universer-migration-manifest.jsonl`。工具向文件追加记录，每行一个 JSON 对象。
每次运行请使用新文件，避免混淆多次运行的结果。

- `kind: "unit"` 记录一份文档的 `unitID` 和 `status`。`migrated` 表示已提交，`failed` 的原因见 `error`。
- `kind: "hard-deleted"` 列出源库中所有已永久删除的文档 ID。终端的 `reserved IDs` 显示其数量。请勿复用这些 ID。

| 退出码 | 下一步 |
| --- | --- |
| `0` | 预检通过后可以迁移。迁移成功后核对目标数据 |
| `1` | 有文档失败，工具会继续处理其余文档。查看 `status` 为 `failed` 的记录 |
| `2` | 配置错误或批次中断。查看终端报错，确认哪些文档已经提交 |

## 重试未完成的文档

每份文档单独提交。**目标端已有相同 ID 时，工具会拒绝写入。**
如果迁移中断，结果文件可能缺少最后一次提交的记录。请先对照源库 `universer.unit` 和目标库
`collaboration.units` 中的 `unit_id`，确认哪些文档尚未迁移。

全量迁移要求目标为空。已有部分文档提交时，只重试剩余的文档。
例如，若只有 `budget-2026` 失败，修复错误后用 `--unit` 指定它的 `unitID`。

```bash
pnpm migrate --unit budget-2026 --manifest retry.jsonl
```

重试多份文档时可重复传入 `--unit`。如果数据库回滚后目标桶中留有单元格块，工具只复用内容完全一致的块。

## 切换到 SDK

核对两端的文档 ID 和回收站状态，抽查文档内容、编辑历史和附件。确认用户能按原有权限访问文档后，
将应用切换到 SDK 并恢复写入。
