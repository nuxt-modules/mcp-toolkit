---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Improve MCP Events DX, observability, and testing:

- Report `method: 'events/subscribe'` (instead of `'events/poll'`) when `events/subscribe` runs its initial `check()`, and log `mcp.event.name` (instead of `mcp.resource.name`) in `evlog()`.
- Populate `mcp.method.name`, `mcp.protocol.version`, `mcp.era`, `mcp.session.id`, `mcp.client`, and `jsonrpc.request.id` in `evlog()` for legacy 2025-* and non-operation JSON-RPC calls via the `message()` observer hook.
- Name the Nitro retry task `mcp:events-retry:<slug>` (removing the `/` that broke `/_nitro/tasks/:name`) and register it automatically whenever an endpoint discovers `events/` definitions so `server/mcp/index.ts` webhook configuration works out of the box.
- Add `allowInsecureCallbacks` to `McpWebhookOptions` for local development and integration testing against `http://localhost` / loopback callbacks.
- Add `createMcpEventLog()` for monotonic cursor logs with `eventId` deduplication and optional `McpEventsStorage` persistence.
- Add `listMcpEvents`, `pollMcpEvent`, `subscribeMcpEvent`, `unsubscribeMcpEvent`, `verifyMcpWebhookSignature`, `createMockWebhookReceiver`, `createMcpTestClient` event methods, and `auditMcpHandler` event schema/delivery checks to `@nuxtjs/mcp-toolkit/testing`.
