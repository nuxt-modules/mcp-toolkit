---
'nitro-mcp-toolkit': minor
'@nuxtjs/mcp-toolkit': minor
---

The SDK engine (`engine: 'sdk'`) now serves legacy sessions and `era: 'legacy'`, which it used to refuse with `mcp.UNSUPPORTED_BY_ENGINE`. Sessions answer as they do on the default engine: `initialize` opens one and returns its `MCP-Session-Id`, later requests without it get HTTP `400`, an unknown ID gets `404`, `DELETE` ends it, `maxSessions` caps them (1,000 with `session: true`), and `event.context.mcp.sessionId` is set on legacy requests. Each request in a session still reaches its handlers with its own event. An `era: 'legacy'` endpoint refuses 2026-07-28 requests with HTTP `400`. Extension plugins remain h3-mcp only.
