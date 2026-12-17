---
'nitro-mcp-toolkit': minor
'@nuxtjs/mcp-toolkit': minor
---

Improve MCP Events webhook DX, observability, and serverless/edge resilience:

- Export edge-safe `mcpEventsRetryHandler(handler, options?)` for Vercel Cron Jobs and external HTTP schedulers, and return `{ retried, delivered, failed, expired }` from `handler.retryEvents()`.
- Reject cache/non-listable storage drivers (`vercel-runtime-cache`, `lru-cache`, or custom stores whose `getKeys()` omits written keys) with `mcp.WEBHOOK_STORAGE_UNSUPPORTED` instead of silently dropping webhooks and retries.
- Emit structured `evlog` wide events for webhook deliveries (`delivered`, `retrying`, `failed`, `skipped`) via `evlog().delivery()`.
- Persist a write-ahead `pending:*` record before outbound delivery so mid-flight serverless kills still retry, cap fanout concurrency to 6 with per-subscriber isolation, use direct subscription key lookups on subscribe/unsubscribe/retry, include the signing secret in the callback verification cache key so secret rotation re-verifies ownership, and warn in production when falling back to in-memory storage.
