---
"nitro-mcp-toolkit": major
"@nuxtjs/mcp-toolkit": major
---

Trace MCP servers with no setup. Every endpoint now writes one OpenTelemetry server span per MCP message, such as `tools/call refund` or `tools/list`, to the tracer provider your app registers, and records nothing when there is none. Spans join the request's trace, link the client's `traceparent` from `_meta`, and carry the attributes Vercel's MCP observability groups by: outcome, client name, route, and authentication outcome. Raw user agents and requests refused by authentication are never recorded.

Deploying to Vercel needs no code: on the `vercel` preset, the module registers `@vercel/otel` at startup unless your app already registered a provider. Add a sampling rule for your MCP route under **Settings > Tracing** in the Vercel project. `registerVercelOTel()` from `nitro-mcp-toolkit/vercel` and `@nuxtjs/mcp-toolkit/vercel` registers it by hand.

Configure spans with the `tracing` option: `{ route, captureArguments, captureResult }` records more, and `false` turns them off.

Breaking: `otel()` is no longer an observer. Pass its result as `tracing` instead of in `observers`. `@opentelemetry/api` is now a dependency instead of an optional peer.
