---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Make the built-in `send-feedback` tool pass MCP quality checks. It now declares `idempotentHint: false`, since each call records another report, and an `outputSchema` of `{ message: string }`, so clients receive the acknowledgement as `structuredContent` alongside the JSON text. Reports from clients that send `tool_name` instead of `toolName` now keep the tool name.
