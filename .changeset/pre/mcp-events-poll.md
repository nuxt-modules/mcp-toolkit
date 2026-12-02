---
'nitro-mcp-toolkit': minor
'@nuxtjs/mcp-toolkit': minor
---

Add experimental MCP Events (SEP-3415) with webhook and poll delivery, on both the h3-mcp and SDK engines. Define an event type with `defineMcpEvent({ name, inputSchema, payloadSchema, authorize, scopes, match, check })` in `server/mcp/events/`, or pass it to `createMcpHandler({ events })`; event types always state their `name`.

With `eventsOptions: { webhook: true }`, clients subscribe with `events/subscribe` and a callback URL, and `definition.emit({ eventId, data })` sends a signed Standard Webhooks POST to every subscriber whose arguments `match`. The toolkit requires an authenticated caller, verifies the callback with a challenge, and stores subscriptions with a TTL (in memory, or any unstorage mount through `webhook.storage`). A failed delivery is kept and retried 1, 4 and 10 minutes later by `handler.retryEvents()`, which the module runs from a Nitro scheduled task every minute; `webhook.retryCron` changes the schedule or turns it off. Give an event type a `check` function to also serve `events/poll`, and to let webhook subscribers replay from a cursor: pass `emit({ eventId, cursor, data })` the position after each occurrence, and each delivery carries a cursor that never passes an undelivered occurrence.

Subscriptions that no longer hold receive a signed `terminated` envelope and are deleted: `retryEvents()` ends those to removed event types or incompatibly changed schemas, and `definition.terminate({ principal, match })` ends a principal's subscriptions when access is revoked.

`eventsOptions.chatgpt`, on by default, speaks the draft dialect ChatGPT reads: a top-level `capabilities.events`, `webhook-id` equal to the `eventId`, and the draft's error codes, `-32011` to `-32015`. Subscribers' webhook secrets are redacted from the observers' `message` hook. Polls reach observers, hooks and tracing as operations with `kind: 'event'`; webhook deliveries reach the observer's `delivery` callback and the `mcp:event:delivery` hook.
