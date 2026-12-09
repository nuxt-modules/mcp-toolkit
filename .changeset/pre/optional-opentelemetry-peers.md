---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Make `@vercel/otel` and the OpenTelemetry SDK packages optional peer dependencies instead of dependencies. They made up about 27 MB of a 32 MB install. MCP spans still reach Vercel's tracing and MCP observability without them. To export spans your app creates itself as well, install `@vercel/otel`; npm, pnpm and Bun install the OpenTelemetry packages it needs with it:

```bash
pnpm add @vercel/otel
```
