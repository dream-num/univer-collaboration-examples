# Worktree

[English](./README.md) | 简体中文

Worktree 是一个或多个 Unit 的隔离草稿，面向"Agent 编辑、人类审阅"的场景：Agent 在 draft 里反复
编辑，完成后标记 Ready；人类通过 Web 审阅结果，决定是否进入 trunk。完整流程见
[Worktree：Agent 编辑与人类审阅](https://docs.univer.ai/zh-CN/ai/worktree)；本示例只展示 draft
协同链路和生命周期操作。

```bash
pnpm example:worktree
```

打开 <http://127.0.0.1:3010/?unit=worktree-sheet&worktree=demo-worktree>。示例会创建固定的
`demo-worktree`，初始为 draft。页面同时扮演两个角色：Agent 的操作（Mark ready）和 Reviewer 的操作
（Merge、Reopen、Discard）分成两组，只启用当前状态允许的操作。Trunk/Draft 切换视图，状态行提示下一步做什么。

```text
create → draft → ready → merged
           ↑       │
           └ reopen┘
draft / ready → discarded
```

| 状态 | 含义 | 可用操作 |
| --- | --- | --- |
| draft | 编辑中；trunk 看不到这些修改 | Ready、Discard |
| ready | 已冻结等待审阅；拒绝编辑 | Merge、Reopen、Discard |
| merged | draft 的修改已进入 trunk；终态 | 无 |
| discarded | draft 的修改已放弃；trunk 不受影响；终态 | 无 |

Ready 和 Merge 刻意分成两步：Ready 冻结 Agent 的产出，划出审阅边界；Merge 是审阅者的决定。Reopen 把
ready 的 draft 交回去再改一轮；Discard 放弃 draft，不影响 trunk。merged 和 discarded 会在重启后保留；
要重新走一遍生命周期，先停止服务，运行 `pnpm --filter @univerjs/collaboration-example-worktree reset`
删除 `.data`，再重新启动。

只需要阅读 `server/main.ts` 和 `web/main.ts`。Worktree 有独立 Service、Adapter 和协同路径，
只与 trunk Endpoint 共享一次性 ticket store。trunk 与 Worktree SQLite Adapter 共享
`.data/collaboration.sqlite`，数据与 Worktree 状态都会在服务重启后保留。

升级前先停止旧服务。示例在启动时通过 SDK 迁移已有的 core 和 Worktree schema，然后打开 Adapter。
Worktree schema 需要升级时，SDK 会先在数据库旁创建备份，例如 v3 的备份为
`.data/collaboration.sqlite.worktree-v3.backup`。已有 Unit、draft 和 Worktree 状态都会保留。

本示例使用固定演示用户，未校验权限。`UniverCollabWorktreeService` 与 `UniverCollabWorktreeEndpoint`
的 middleware 链独立于主协同模块，未注册时默认直接执行；生产接入时按角色分别注册草稿读写与审阅流转
middleware，详见 [Worktree 草稿与审阅](https://docs.univer.ai/zh-CN/server/collaboration/extensions/worktree)。

## 相关的包

Worktree 的 Adapter 在 [univer-collaboration-sdk-community](https://github.com/dream-num/univer-collaboration-sdk-community) 以 Apache-2.0 开源，发布到 npm 时与 SDK 其余
部分使用相同的包名和版本号。可以直接使用，也可以参考源码实现自己的。

| 包 | 说明 |
| --- | --- |
| [`@univerjs-pro/collaboration-worktree-database-sqlite`](https://github.com/dream-num/univer-collaboration-sdk-community/blob/main/packages/collaboration-worktree-database-sqlite/README.zh-CN.md) | 基于 `libsql` 的 SQLite Adapter。本示例使用。 |
| [`@univerjs-pro/collaboration-worktree-database-postgres`](https://github.com/dream-num/univer-collaboration-sdk-community/blob/main/packages/collaboration-worktree-database-postgres/README.zh-CN.md) | 基于 `node-postgres` 的 PostgreSQL Adapter，单节点或多节点。 |
| [`@univerjs-pro/collaboration-worktree-database-memory`](https://github.com/dream-num/univer-collaboration-sdk-community/blob/main/packages/collaboration-worktree-database-memory/README.zh-CN.md) | 进程内 Adapter，用于测试和临时服务。 |
