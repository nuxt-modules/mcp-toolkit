---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

`mcpTasks({ storage })` now counts a task against `max` before saving it, so parallel calls can no longer start more tasks than `max` allows. Answers and cancellations sent through another instance no longer pile up in storage: each outstanding input request keeps one entry, updates to a task that isn't waiting for input write nothing, and a task's entries are removed when it finishes or expires.
