---
'nitro-mcp-toolkit': patch
'@nuxtjs/mcp-toolkit': patch
---

The `mcp:auth` hook and an observer's `auth` callback now report every authentication decision. A request with no credential or a malformed one is reported as a denied `authenticate` decision with no `scheme`, a static `auth.tokens` match as a granted one, and an OAuth token that verifies without a `sub` on an endpoint with `authorize` as denied, matching the `401` it receives. Before, these requests reached `mcp:request:end` as `unauthenticated` or succeeded without any `mcp:auth` event.
