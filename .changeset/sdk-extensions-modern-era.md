---
'nitro-mcp-toolkit': patch
---

The experimental SDK engine no longer advertises protocol extensions, such as `mcpTasks()`, to 2025-era clients in `initialize`. Their methods are served only on the 2026-07-28 revision, so those clients were offered an extension they could not call. This matches the default h3-mcp engine.
