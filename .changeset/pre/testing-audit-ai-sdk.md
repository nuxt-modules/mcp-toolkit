---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Expand `nitro-mcp-toolkit/testing` (re-exported from `@nuxtjs/mcp-toolkit/testing`) with catalog auditing, server-less Vercel AI SDK bridging, and single-tool testing helpers, and align `toolResult()` typing with `outputSchema`:

- `auditMcpHandler(handler, options?)` audits an MCP handler's advertised catalog in memory: `tools/list` UTF-8 byte and estimated token budgets (`maxCatalogBytes`, `maxCatalogTokens`), missing or over-length tool descriptions (`maxDescriptionLength`, default `300`), undocumented parameters, missing behavioral `annotations`, missing root `type: "object"`, unreferenced `$defs`/`definitions`, optional live execution of JSON Schema `examples` and `_meta.inputExamples` (`executeExamples: 'read-only' | true`), and prompt tool-reference validation.
- `toAiSdkTools(handler, options?)` bridges an in-memory `McpFetchHandler` directly into a Vercel AI SDK `ToolSet` (`generateText` / Evalite) without running an HTTP server or installing `@ai-sdk/mcp`.
- `structuredOf<T>(result)` reads typed `structuredContent` from a tool result and throws a clear error when absent; `invokeMcpTool(tool, args?, options?)` runs one `defineMcpTool` definition through the real MCP pipeline in memory with optional `era`, `headers`, `url`, and per-request `context`.
- `createMcpTestClient` now loads optional peer `@modelcontextprotocol/client` dynamically and throws an actionable install hint when it is missing, so the other testing helpers work without `@modelcontextprotocol/client` installed.
- `toolResult()` and `McpToolResult<T>` now type-check `structuredContent` against a tool's `outputSchema` (allowing `isError: true` envelopes without `structuredContent`).
