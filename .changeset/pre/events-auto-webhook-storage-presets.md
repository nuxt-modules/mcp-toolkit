---
'nitro-mcp-toolkit': minor
'@nuxtjs/mcp-toolkit': minor
---

Auto-enable MCP Events webhook delivery for emit-only events and add built-in runtime `storage` presets:

- Auto-enable webhook delivery when an endpoint registers emit-only events (definitions without `check()`) and neither `eventsOptions.stream` nor explicit `eventsOptions.webhook: false` is set.
- Support `eventsOptions.webhook.storage: 'redis' | 'upstash'` (`McpWebhookStoragePreset`) in both `nuxt.config.ts` and `server/mcp/index.ts`. Presets read credentials lazily at runtime (`REDIS_URL`/`KV_URL` via `ioredis` for `'redis'`, or `UPSTASH_REDIS_REST_URL`+`UPSTASH_REDIS_REST_TOKEN` / `KV_REST_API_*` via Web `fetch` for `'upstash'`), namespace keys under `mcp-events:`, fall back to in-memory storage in local development, and fail fast with `mcp.WEBHOOK_STORAGE_UNSUPPORTED` in production if credentials are missing.
