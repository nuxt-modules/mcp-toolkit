---
'nitro-mcp-toolkit': minor
'@nuxtjs/mcp-toolkit': minor
---

Protocol extensions now run on both engines. `defineMcpExtension` describes an extension once (its `id`, advertised `settings`, JSON-RPC `methods` and claimed `resultType`s), and both the default engine and the SDK engine serve it. Install extensions from `<dir>/extensions.ts`, or with the new `extensions` option of `createMcpHandler`.

The tasks extension (SEP-2663) is built in on this contract, so it no longer needs `h3-mcp/tasks`:

```ts
// server/mcp/extensions.ts
import { defineMcpExtensions, mcpTasks } from 'nitro-mcp-toolkit'

export default defineMcpExtensions([mcpTasks({ max: 100 })])
```

A tool answers with `mcpTask(event, { run })` after checking `canCreateTask(event)`; clients poll `tasks/get`, answer `task.requestInput` with `tasks/update`, and cancel with `tasks/cancel`. `hasClientExtension` and `requireClientExtension` check a client's declared extensions. Task status notifications are not sent yet.

An extensions file on an SDK endpoint no longer fails the build: toolkit extensions run there, and an h3-mcp plugin (such as `mcpUi()`) is refused with `mcp.UNSUPPORTED_BY_ENGINE` when the handler is created.
