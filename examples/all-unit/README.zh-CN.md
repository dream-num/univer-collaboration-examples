# All Unit

[English](./README.md) | 简体中文

其他示例各讲一项能力，`all-unit` 把它们装配到同一个应用里，方便看清它们如何配合：六种 Unit、文件存储、
服务端导入导出、嵌入的 Office 附件、评论和编辑历史。

```bash
pnpm install
pnpm example:all-unit
```

打开 <http://127.0.0.1:3010>，在侧边栏切换 Unit。

- **New Unit**：选择 Sheet、Doc、Slide、Board、Base 或 PDF，填写名称并创建。
- **Import**：直接打开文件选择器，选完立即导入。Excel、CSV、TSV 导入为 Sheet，Word、PowerPoint、PDF
  分别导入为 Doc、Slide、PDF。导入成功后自动打开新 Unit；停止等待不会取消服务端已经开始的转换。
- 侧边栏按创建时间从新到旧排列，创建时间相同时按 Unit ID 升序排列。页面加载和切回标签页时刷新列表；
  编辑会更新 Unit 的修改时间，列表位置不变。

| 能力 | 支持范围 | 怎么试 |
| --- | --- | --- |
| 实时协同 | Sheet、Doc、Slide、Board、Base、PDF | 在另一个浏览器打开同一个 Unit |
| 图片和附件 | 支持插入的编辑器 | 插入图片，文件通过 File Endpoint 上传 |
| 导入导出 | Sheet、Doc、Slide、Base、PDF；Board（导出 PPTX） | 功能区 Start 标签页的 **File** 菜单：**Open(File)** 和 **Save As**；Base 在表格工具栏右侧的 **File**；Board 在右上角设置菜单的 **Save As → PPTX**。导入完成后右下角出现通知，点击其中的链接打开新 Unit |
| 嵌入的 Office 附件 | Sheet、Doc | 导入带 Word 或 Excel 嵌入对象的文件，选中后可以预览、下载或转为在线 Unit |
| 评论 | Sheet、Doc、Slide、Base、Board | Sheet 右键单元格；Doc 在 **Insert** 标签页；Slide 右键元素；Base 在记录的操作里；Board 在左侧工具栏 |
| 编辑历史 | Sheet、Doc、Slide、Base、Board | Sheet、Doc、Slide、Base 在功能区；Board 在右上角设置菜单 |
| 打印 | Sheet、Doc、Slide、Board、PDF | 功能区 Start 标签页的 **Print**；Board 在右上角设置菜单 |

导出时使用已转换附件的在线版本，在转换出的 Unit 里做的修改会进入导出文件。

有两处空缺来自包本身：Univer 没有 Base 的打印 UI，也没有 PDF 的评论和历史 UI。
每个 `web/univer/units/<type>/index.ts` 注册自己这类 Unit 有的能力，并注明没有的。

PDF 转换在 `@univerjs-pro/exchange-node` 里是可选模块：`server/main.ts` 引入了 `@univerjs-pro/exchange-node/pdf`，
示例依赖 `@univerjs-pro/exchange-pdf-node-binding`。从 PDF 文件导入的 Unit 可以连同编辑一起导出。侧边栏里空白创建的
`PDF` Unit 也可以导出插入的图片和文字框，包括移动图片和编辑文字后的结果。

建议一起阅读：

- `server/main.ts`：组装协同、File、Exchange、Comment 和 History 的 Service 与 Endpoint。它们共用
  `.data/collaboration.sqlite`，文件内容写入 `.data/files`。
- `server/units.ts`：定义六个默认 Unit，并为新建操作提供空白内容。
- `server/unit-routes.ts`：提供 Unit 列表和新建接口。
- `server/unit-service.ts` 通过协同 Service 创建 Unit，并从目录读取 Unit 摘要。
- `server/unit-repository.ts`：从 SQLite 读取 Unit 名称和最近修改时间。
- `web/app.tsx`：组装 React 页面，侧边栏和弹窗组件放在 `web/ui/`。
- `web/api/import.ts`：通过 File 和 Exchange Endpoint 上传文件并等待导入结果。
- `web/univer/mount-editor.ts`：创建 Univer 实例并装上所有 Unit 类型共用的插件，然后交给对应类型的模块。
- `web/univer/units/<type>/index.ts`：从上到下注册这类 Unit 的插件：编辑器、评论、协同客户端、历史、打印、导入导出。
  共用的服务端地址在 `web/univer/config.ts`。
- `web/univer/import-export/`：导入导出的菜单、对话框和上传通知。Univer 1.2.0 起 exchange 包不再内置这些，
  这里按 Unit 类型抄自 [Univer showcase 的迁移示例](https://office.univer.ai/showcase/sheets/custom-import-export)，只保留 `en-US` 和 `zh-CN` 语言。
  这些视图用到的 Tailwind 类有一部分没有任何 Univer 包提供，由 `import-export/utilities.css` 补齐。

Unit 链接带类型，形如 `/?unit=<id>&type=<type>`，可以复制到另一个浏览器进行协同。

当前编辑器的 `univer` 和 `univerAPI` 挂在 `window` 上，方便在浏览器控制台调试。

所有请求都是固定的 `demo-user`，所有操作都被允许。这只是本地教学配置，不包含登录、成员和权限；
权限接入见 [`permissions`](../permissions/README.zh-CN.md) 示例，生产环境需在主协同 Service / Endpoint 及已启用的各扩展
Service 上分别注册 middleware，详见
[Middleware 与 Event](https://docs.univer.ai/zh-CN/server/collaboration/middleware-and-events)。

Unit、评论、历史和文件在重启后都会保留，删除 `.data` 可以重新开始。`HOST`、`PORT`、`DATABASE_PATH`、
`FILES_PATH` 可以覆盖服务端默认值。Exchange 任务只存在于当前进程，进程停止后会丢失。

```bash
pnpm --filter @univerjs/collaboration-example-all-unit typecheck
```
