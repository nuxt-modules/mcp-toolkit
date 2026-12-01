---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

The h3-mcp and SDK engines now answer unknown tools, resources and prompts, and tool results that break their `outputSchema`, with the same error and HTTP status.

A result that breaks a tool's `outputSchema` is now checked by the toolkit before either engine sees it. It answers `-32603` (HTTP `500` on the modern revision), the error id `mcp.OUTPUT_SCHEMA_MISMATCH`, and a message listing each failing field. Observers report it as an `error` instead of a `success`. Previously h3-mcp answered `-32602` and the SDK engine `-32603`.

On the SDK engine, an unknown tool, resource or prompt now answers like h3-mcp: `Tool not found`, `Resource not found` with the `uri` in `data`, or `Prompt not found`, with HTTP `400` on the modern revision. A resource or prompt that fails internally answers HTTP `500`.

A resource that throws a 4xx error answers `-32002` to 2025-era clients, as that revision asks, and `-32602` to `2026-07-28` clients.
