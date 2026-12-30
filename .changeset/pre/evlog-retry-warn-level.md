---
"nitro-mcp-toolkit": patch
---

Keep retrying webhook delivery wide events at `warn` level with `evlog` 2.41 and later. `evlog` 2.41 automatically elevates `5xx` wide events to `error` unless the level is set explicitly, so a transient `503` webhook retry now sets `logger.setLevel('warn')`.
