---
'nitro-mcp-toolkit': patch
'@nuxtjs/mcp-toolkit': patch
---

Harden default MCP Events webhook delivery against DNS-based SSRF and DNS rebinding:

- Resolve callback hostnames before connecting in the default webhook sender (`createPinnedWebhookFetch`), rejecting any non-public IPv4 or IPv6 address (including private ranges, link-local/metadata, loopback, ULA, multicast, NAT64, and dotted or hex IPv4-mapped IPv6 addresses) with `forbidden_destination` across verification, deliveries, and retries.
- Pin the validated IP on the outbound socket while preserving the original `Host` header, TLS SNI `servername`, and certificate hostname verification, using lazy dynamic imports so the runtime bundle stays edge-safe with no static Node dependencies.
