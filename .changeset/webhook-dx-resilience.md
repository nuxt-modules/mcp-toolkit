---
'nitro-mcp-toolkit': minor
'@nuxtjs/mcp-toolkit': minor
---

Improve MCP Events webhook DX and serverless/edge resilience:

- Export edge-safe `mcpEventsRetryHandler(handler, options?)` for Vercel Cron Jobs and external HTTP schedulers, and return `{ retried, delivered, failed, expired }` from `handler.retryEvents()`.
- Derive a callback-scoped principal automatically for unauthenticated subscribers to `public: true` events (keeping private events fail-closed and `webhook.principal` as an override).
- Persist a write-ahead `pending:*` record before outbound delivery so mid-flight serverless kills still retry, cap fanout concurrency to 6 with per-subscriber isolation, use direct subscription key lookups on subscribe/unsubscribe/retry, and warn in production when falling back to in-memory storage.
