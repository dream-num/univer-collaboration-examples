# Univer Collaboration SDK

English | [简体中文](./README.zh-CN.md)

This repository contains runnable examples for the Univer Collaboration SDK and an
[offline migration tool for Universer](./tools/universer-migration/README.md). The public
documentation is maintained on [docs.univer.ai](https://docs.univer.ai/server/collaboration/overview).

## Start here

1. Follow the documentation site's [Quick Start](https://docs.univer.ai/server/collaboration/quick-start)
   and use two browsers to verify the HTTP, WebSocket, and OT path.
2. Choose an example below for the capability you want to explore, then compare its minimal
   frontend and backend source.
3. Use the [Collaboration documentation](https://docs.univer.ai/server/collaboration/overview) for
   architecture, middleware, identity, persistence, and production guidance.

## Choose an example

All examples use the same minimal `web/main.ts + server/main.ts` structure and can run
independently. Start with [`quick-start`](./examples/quick-start/README.md) to establish the main
collaboration path, then choose another example for the capability you want to explore.

| Example | What it demonstrates |
| --- | --- |
| [`quick-start`](./examples/quick-start/README.md) | Minimal real-time Sheet collaboration path |
| [`database-adapter`](./examples/database-adapter/README.md) | SQLite persistence and restart recovery |
| [`permissions`](./examples/permissions/README.md) | Trusted identity and server-side permission boundaries |
| [`object-permissions`](./examples/object-permissions/README.md) | Worksheet and range protection with an application-owned ACL |
| [`history`](./examples/history/README.md) | Version history service and browser entry |
| [`comments`](./examples/comments/README.md) | Thread Comment service and frontend entry |
| [`worktree`](./examples/worktree/README.md) | Complete draft, ready, reopen, and merge lifecycle |
| [`file-service`](./examples/file-service/README.md) | File Service and File Endpoint for images and attachments; Unit data records only the file ID |
| [`exchange`](./examples/exchange/README.md) | Server-side Sheet import/export with `exchange-node` |
| [`all-unit`](./examples/all-unit/README.md) | Six Unit types with files, import/export, embedded attachments, comments, history, and print in one application |
| [`multi-node`](./examples/multi-node/README.md) | Three-tier multi-node deployment with collaboration nodes, stateless import/export nodes, and independent Exchange Workers over Redis, RabbitMQ, Nginx, PostgreSQL, and S3; needs a multi-node License |

## Run the examples

Prepare Node.js 24 or later and pnpm:

```bash
pnpm install
pnpm example:quick-start
```

The other examples use the same command form:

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

### License

If you have a License, set two variables in the terminal before running the commands above:

```bash
export UNIVER_LICENSE="$(cat license.txt)"
export UNIVER_LICENSE_KEY="$(cat licenseKey.txt)"
```

The build writes `UNIVER_LICENSE` into the browser bundle; at startup the server passes `UNIVER_LICENSE` and
`UNIVER_LICENSE_KEY` together to `UniverCollabService`. With neither set, the examples run on the free tier: one node
with 3 collaborative editing connections. `multi-node` needs a License that covers multiple nodes.
See [License](https://docs.univer.ai/server/license).

The examples cover only teaching and copyable assembly. They do not include file spaces
or a complete office suite. `file-service`, `exchange`, and `all-unit` keep uploaded files on the
local disk rather than in a production file service; [`file-service`](./examples/file-service/README.md)
explains the routes the Univer client calls and what to change for production.

`quick-start` uses the Memory Adapter to keep setup minimal. The other single-node examples store
collaboration data in their own `.data/collaboration.sqlite` file so state survives server restarts.
`multi-node` requires Docker Compose and builds inside its containers. Its three service tiers share PostgreSQL and S3 alongside Redis and RabbitMQ, with persistent data stored in Docker volumes.

Fixed users, demo authorization, and local secrets are for teaching only and are not production
configuration. Before integrating in production, read
[Identity and authorization](https://docs.univer.ai/server/collaboration/identity-and-authorization),
[Middleware and Events](https://docs.univer.ai/server/collaboration/middleware-and-events), and
[Database Adapters](https://docs.univer.ai/server/collaboration/database-adapters).
