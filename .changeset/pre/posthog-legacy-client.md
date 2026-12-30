---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

The PostHog observer now sends `$mcp_client_name` and `$mcp_client_version` on every event of a legacy session, not only on `$mcp_initialize`, so PostHog's Harness column and client breakdowns recognise 2025-revision clients. The observer remembers each session's client from its handshake, for up to 1,000 sessions per server instance; a request that reaches an instance which did not see the handshake still arrives without a client.
