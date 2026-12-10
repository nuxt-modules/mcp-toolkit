---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Measure a result's size only when an observer watches the call. Every endpoint traces by default, so every tool call, resource read and prompt serialized its whole result an extra time to count its bytes, even with no OpenTelemetry tracer registered. Observers, `mcp:tool:called` and traced requests still receive `responseBytes` and `estimatedResponseTokens` as before.
