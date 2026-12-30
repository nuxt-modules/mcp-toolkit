# Events (experimental) — 1.0

## Define an event type

`defineMcpEvent({ name, inputSchema, payloadSchema, authorize?, scopes?, public?, match?, payload?, check? })` under `server/mcp/events/` serves the MCP Events extension (SEP-3415) on both `2026-07-28` and `2025-*` Streamable HTTP clients, on both engines, with poll, push (`events/stream`), and webhook delivery.

## SSE push delivery (`events/stream`)

Set `eventsOptions: { stream: true }` (or `{ stream: { heartbeatMs?, minHeartbeatMs?, maxHeartbeatMs?, maxStreams?, principal? } }`) to serve `events/stream` SSE push alongside poll or webhook delivery. Clients receive `notifications/events/active`, replayed and live `notifications/events/event`, periodic `notifications/events/heartbeat`, and `notifications/events/terminated` on `definition.terminate()`. On Vercel, open streams close cleanly with a `complete` result before `maxDuration`.

## Webhook delivery

For webhook (what ChatGPT, eve through Vercel Connect, and the AI SDK consume), webhook delivery turns on automatically whenever an endpoint registers emit-only events (definitions without `check()`) and does not set `stream` or `webhook: false`; set `eventsOptions: { webhook: true }` to enable webhooks on pollable events too, or `webhook: false` to disable them. Call `definition.emit({ eventId, data })` where the app learns of the event, inside `event.waitUntil()` on serverless; `match(args, occurrence, subscriber)` picks subscribers, and `payload(occurrence, subscriber)` returns the `data` that subscriber may read, or `null` to skip it, rechecking access at each delivery (`subscriber` is `{ id, principal, name, arguments }`). A skip reaches observers as `outcome: 'skipped'` and moves the cursor like a delivery.

## Retries

Each initial delivery persists a write-ahead pending record before calling `fetch` (cleared on `2xx` or permanent failures), so serverless kills mid-request are still retried. Failed deliveries are retried for 15 minutes (1, 4 and 10 minutes after each failure) by `handler.retryEvents()`, which returns `{ retried, delivered, failed, expired }`. Webhook subscriptions enforce atomic per-principal (`maxSubscriptionsPerPrincipal`, default 32) and endpoint (`maxSubscriptions`, default 1024) limits, and outbound fanout runs with fair per-principal round-robin scheduling (bounded total concurrency 6, max 2 concurrent per principal) and per-principal execution budgets (`deliveryBudgetMsPerPrincipal`, default 5000ms; excess deliveries defer to retry with `reason: 'budget_exceeded'`). The module registers a Nitro scheduled task named `mcp:events-retry:<slug>` (e.g. `mcp:events-retry:mcp`) whenever `eventsOptions.webhook` is set or `events/` definitions are discovered (`retryCron`, default every minute; `false` to schedule it yourself). On Vercel (where Nitro 2 does not convert `scheduledTasks` to Cron Jobs) or external schedulers, export `mcpEventsRetryHandler(mcp)` from a server route (edge-safe `CRON_SECRET` bearer auth by default, or custom `{ secret }` / `{ authorize }`) and add it to `nitro.vercel.config.crons`. Pass `allowInsecureCallbacks: true` only in local development/tests to accept `http://` and loopback callback URLs.

## Cursor logs and auto-poll

Set `eventsOptions: { storage: 'upstash', poll: true, webhook: true }` to automatically record every `emit()` into a per-event cursor log and serve `events/poll` (plus cursor replay for `events/subscribe` and `events/stream`) without writing `check()`. Auto-poll reuses `authorize`, `match`, and `payload`, isolates log write failures so webhooks still deliver, and accepts `{ storage?, prefix?, maxEntries?, intervalMs? }`. Both `defineMcpEvent({ pollIntervalMs })` and runtime `poll.intervalMs` accept a number or a per-request function (for example, to return shorter `nextPollMs` for paid plans); custom `check()` functions can also return `nextPollMs` per response. For custom `check` functions, use `createMcpEventLog({ storage?, prefix?, maxEntries? })`, where `storage` accepts `'upstash'`, `'redis'`, or any `McpEventsStorage`. When using `'upstash'` or `'redis'`, `createMcpEventLog` uses an atomic Redis Lua `EVAL` script for appends and `MGET` / `HMGET` for polls (no read-modify-write race across serverless instances, and zero entry reads on idle polls).

## Production storage

Webhook needs an authenticated caller (OAuth `sub` by default, or `webhook.principal`) and, in production, persistent storage: set `eventsOptions: { storage: 'upstash' }` (or `'redis'`) once to share a runtime preset across webhooks and auto-poll logs, or override `webhook.storage` / `poll.storage` individually. `'upstash'` reads `UPSTASH_REDIS_REST_URL`+`UPSTASH_REDIS_REST_TOKEN` or `KV_REST_API_*` via Web `fetch`; `'redis'` reads `REDIS_URL`/`KV_URL` via `ioredis`. Both work in `nuxt.config.ts` or `server/mcp/index.ts`, read env vars lazily at runtime, use in-memory storage under `NODE_ENV=test` (even if Redis env vars are set) and in local dev when env vars are unset, and fail fast in production (`NODE_ENV=production` or `VERCEL=1`) when env vars are missing. For other platforms, pass a custom `McpEventsStorage` such as `useStorage('mcp-events')` in `server/mcp/index.ts` mounted on a durable Nitro storage driver (`upstash` on Vercel, `redis`, `cloudflare-kv-binding`, `netlify-blobs`, `deno-kv`, or `fs` for a single server). Cache drivers such as `vercel-runtime-cache` (including NuxtHub `hub:kv` overridden to `vercel-runtime-cache` in `$production`) or `lru-cache` are rejected with `mcp.WEBHOOK_STORAGE_UNSUPPORTED` because they evict entries or return `[]` from `getKeys()`; falling back to in-memory storage logs a warning in production. Delivery outcomes (`delivered`, `retrying`, `failed`, `skipped`) flow to `evlog()` wide events and the Nitro `mcp:event:delivery` hook. To keep subscriptions in the app's own table, pass `webhook.subscriptions: { get, list, save, update, remove }` (`McpEventSubscriptionStore`); `save` receives the subscribing request, and `storage` then holds only pending retries and verified callback URLs.

## ChatGPT

ChatGPT needs a Plus subscription or higher to subscribe, and its OAuth provider must issue JWT access tokens whose `aud` is the exact MCP URL. See https://mcp-toolkit.nuxt.dev/1.x/core/events/chatgpt (eve: /1.x/core/events/eve, AI SDK: /1.x/core/events/ai-sdk).

## Poll delivery

For poll, add `check(args, { cursor, maxEvents, maxAgeMs? }, event)` returning `{ events, cursor, hasMore?, truncated? }`; with a `null` cursor return only the starting cursor.

## Replay and termination

With `check`, webhook subscribers can replay from a cursor; pass `emit({ eventId, cursor, data })` with the position after each occurrence. `retryEvents()` also ends subscriptions to removed event types or incompatibly changed schemas with a signed `terminated` envelope; call `definition.terminate({ principal, match? })` when access is revoked. Give every occurrence a stable `eventId`.

## ChatGPT dialect

`eventsOptions.chatgpt` (default `true`) only adds the top-level `capabilities.events` ChatGPT reads. Errors always use SEP-3415's codes (`-32023` to `-32027`) in-band with HTTP 200, `webhook-id` is random per message, and 2026-07-28 `events/*` requests need an `Mcp-Name` header matching `params.name` (`400`/`-32020` otherwise). The official SDK's `EventsClientExtension` (2.6.0+) works on both engines. See https://mcp-toolkit.nuxt.dev/1.x/core/events/observability-compatibility.
