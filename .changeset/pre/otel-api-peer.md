---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

`@opentelemetry/api` is now an optional peer (`^1.9.0`) instead of a dependency pinned to `>=1.9.0 <1.10.0`. On Vercel, the module registers `@vercel/otel` through the app's own copy of the API. Before, an app on `@opentelemetry/api` 1.10 got a second 1.9 copy, and spans it created itself, such as with `trace.getTracer()` in a tool, were silently dropped because API 1.10 does not read a tracer provider that 1.9 registered. `@vercel/otel` still ships with the toolkit, so Vercel tracing needs no install. Apps on API 1.10 see a pnpm peer warning from the OpenTelemetry SDK 2.x packages `@vercel/otel` uses, until it moves to SDK 3; tracing works.
