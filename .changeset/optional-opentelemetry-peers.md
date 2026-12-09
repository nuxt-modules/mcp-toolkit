---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Make `@vercel/otel` and the OpenTelemetry SDK packages optional peer dependencies instead of dependencies. They made up about 27 MB of a 32 MB install, but only Vercel tracing uses them. To keep sending MCP spans to Vercel's tracing and MCP observability, install `@vercel/otel` in your app. npm, pnpm and Bun install the OpenTelemetry packages it needs with it:

```bash
pnpm add @vercel/otel
```

Without `@vercel/otel`, a build on the `vercel` preset warns and serves MCP without registering it. Spans still go to any tracer provider your app registers.
