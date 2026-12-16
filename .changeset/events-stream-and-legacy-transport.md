---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add SEP-3415 `events/stream` SSE push delivery and `2025-*` Streamable HTTP transport support for MCP Events:

- Add opt-in `eventsOptions.stream` (`true` or `{ heartbeatMs?, minHeartbeatMs?, maxHeartbeatMs?, maxStreams?, principal? }`) to advertise `'push'` delivery in `events/list` and serve `events/stream` over SSE (`notifications/events/active`, replayed and live `notifications/events/event`, periodic `notifications/events/heartbeat`, `notifications/events/error`, `notifications/events/terminated` on revocation, and graceful `complete` close before Vercel `maxDuration`).
- Support MCP Events (`events/list`, `events/poll`, `events/stream`, `events/subscribe`, `events/unsubscribe`) and capability advertisement (`capabilities.extensions["io.modelcontextprotocol/events"]` and `capabilities.events` when `chatgpt: true`) on `2025-*` Streamable HTTP clients alongside `2026-07-28`, on both `h3-mcp` and `sdk` engines.
- Add `streamMcpEvent`, `client.streamEvent()`, and `{ era: 'legacy' }` support on event testing helpers in `@nuxtjs/mcp-toolkit/testing`.
