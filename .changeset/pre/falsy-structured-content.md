---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

`toolResult({ content: [], structuredContent })` now generates fallback JSON text when `structuredContent` is falsy (`0`, `false`, `""`, or `null`), including on `isError: true` results. Previously a truthiness check left `content` empty (or fell back to `"Tool execution failed"` on error results) for falsy structured values.
