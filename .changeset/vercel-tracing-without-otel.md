---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

On Vercel, MCP spans now reach Vercel's tracing and MCP observability with nothing to install. When the app registered no tracer provider, the toolkit hands each span to Vercel's request telemetry as OTLP JSON, under the request's own trace. A registered provider, including `@vercel/otel`, still takes precedence.
