---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

`mcpTask()` now hands each task's work to the runtime's `waitUntil`. On serverless platforms such as Vercel, a task no longer stops when the function finishes sending its task handle; it keeps running until it settles or the function reaches its maximum duration.
