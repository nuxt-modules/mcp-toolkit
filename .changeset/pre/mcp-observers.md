---
"nitro-mcp-toolkit": major
"@nuxtjs/mcp-toolkit": major
---

Observe every MCP request, definition call and authentication decision, the same way on the h3-mcp and SDK engines. Pass `observers` to `createMcpHandler` or `defineMcpServer`, or listen to the new Nitro hooks `mcp:request`, `mcp:request:end`, `mcp:operation`, `mcp:operation:end` and `mcp:auth` next to `mcp:tool:called`. Each operation ends with an outcome (`success`, `tool_error`, `error`, `refused`, `cancelled` or `input_required`), its duration, and the error the handler actually threw.

Two observers ship as subpaths with optional peer dependencies:

- `nitro-mcp-toolkit/evlog` and `@nuxtjs/mcp-toolkit/evlog` (evlog 2.38 or later) put MCP fields on evlog's wide event, so `useLogger(event)` in a tool writes to the same event. In Nuxt it turns on when `evlog/nuxt` is installed (`mcp: { evlog: false }` opts out); in Nitro, use `mcp({ evlog: true })`.
- `nitro-mcp-toolkit/otel` and `@nuxtjs/mcp-toolkit/otel` record OpenTelemetry spans named after the MCP semantic conventions and continue the client's trace.

Breaking: the `onToolCall` handler option is removed. Use `observers`, or the `mcp:operation:end` hook. An error a hook listener or observer throws is now logged and no longer reaches the client.
