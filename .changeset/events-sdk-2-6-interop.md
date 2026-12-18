---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

MCP Events now works with the official TypeScript SDK's `EventsClientExtension` (`@modelcontextprotocol/client` 2.6.0) on both engines, by poll, push and webhook. To get there, Events follows SEP-3415 whatever `eventsOptions.chatgpt` is set to:

- Errors use SEP-3415's codes, `-32023` to `-32027`, instead of `-32011` to `-32015`, and are answered in the JSON-RPC body with HTTP `200` instead of `403`, `404` or `429`.
- Every webhook message gets its own `webhook-id`, reused across its retries, instead of the occurrence's `eventId`. Receivers that deduplicate on `webhook-id` no longer drop the copies of one event sent to several subscriptions.
- `events/subscribe` and `events/unsubscribe` answer `Unsupported` (`-32026`) on an endpoint without webhook delivery, instead of `-32601`.
- On 2026-07-28, `events/poll`, `events/stream`, `events/subscribe` and `events/unsubscribe` require an `Mcp-Name` header equal to `params.name`, and answer `400` with `-32020` otherwise. SDK clients up to 2.5.0 do not send it.

`eventsOptions.chatgpt` now only controls the top-level `capabilities.events` advertisement.
