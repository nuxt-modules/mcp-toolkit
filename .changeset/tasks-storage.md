---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

`mcpTasks()` takes a `storage` option, such as `useStorage('mcp-tasks')` on a durable driver, so `tasks/get`, `tasks/update` and `tasks/cancel` work on any instance, not only the one that created the task. The work still runs on the creating instance, which picks up input responses and cancellations from other instances every `pollIntervalMs`.

`mcpTask()` now returns a promise. With `storage`, it resolves once the task is stored, so a client never polls for a task that doesn't exist yet. Handlers that `return mcpTask(...)` need no change.
