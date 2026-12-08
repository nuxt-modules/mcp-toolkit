---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Tools whose `outputSchema` is not an object, such as `z.array(item)` or `z.number()`, now work. A primitive return is sent as `structuredContent` on every revision. On 2025 revisions, which only accept objects, the result reaches the client as `structuredContent: { result: value }` and the schema is advertised wrapped the same way, as the official MCP SDK does. Before, one such tool made `tools/list` fail for every 2025-era client on the default engine.
