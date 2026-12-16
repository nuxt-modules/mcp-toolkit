---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

- Load endpoints that serve MCP Events eagerly via a Nitro boot plugin so `event.emit()` delivers webhooks even on a cold instance that has not served the MCP route yet.
- Support `public: true` on `defineMcpEvent()` and `feedback()` so public events and `send-feedback` remain callable without a token on endpoints using `oauth` with `anonymous: true`.
