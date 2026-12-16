---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Harden `events/stream` and `2025-*` MCP Events transport security:

- Rethrow `ScopeRefusal`, `OAuthUnavailable`, and `mcpRefusal` errors from `events/stream` and legacy `events/*` handlers so OAuth `401`/`403` `WWW-Authenticate` challenges and refusal hooks are preserved instead of converted to generic internal errors.
- Enforce `limits.contentType` and legacy protocol version checks before dispatching `events/stream` or `2025-*` `events/*` requests, and stop reflecting unvalidated client `mcp-session-id` headers.
- Close the `maxStreams` TOCTOU race during async cursor replay, add per-principal stream capping (`maxStreamsPerPrincipal`, default `32`), bound SSE write backpressure, mask unexpected internal error messages in `notifications/events/error`, guard empty-principal revocations, and use `Object.hasOwn` for legacy method lookup.
