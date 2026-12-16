---
'nitro-mcp-toolkit': minor
'@nuxtjs/mcp-toolkit': minor
---

Improve MCP Events webhook DX and serverless/edge resilience:

- Export edge-safe `mcpEventsRetryHandler(handler, options?)` for Vercel Cron Jobs and external HTTP schedulers, and return `{ retried, delivered, failed, expired }` from `handler.retryEvents()`.
- Persist a write-ahead `pending:*` record before outbound delivery so mid-flight serverless kills still retry, cap fanout concurrency to 6 with per-subscriber isolation, use direct subscription key lookups on subscribe/unsubscribe/retry, include the signing secret in the callback verification cache key so secret rotation re-verifies ownership, and warn in production when falling back to in-memory storage.
