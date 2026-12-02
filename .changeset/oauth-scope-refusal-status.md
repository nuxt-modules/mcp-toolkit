---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

On an OAuth endpoint, a modern call refused for a missing scope now returns HTTP `403` with the `insufficient_scope` challenge even when the request carries a progress token. Before, the answer was streamed and the refusal arrived inside a `200`, so clients could not step up.

When the authorization server's key set cannot be fetched or read, OAuth endpoints answer `503` instead of `401`, so clients no longer loop back to sign-in during an outage.

A refused token now gets `error="invalid_token"` and an `error_description` naming the failed check on its `401` challenge, and the `mcp:auth` decision carries the same `reason`, such as `expired` or `audience_mismatch`. evlog records it as `mcp.auth.reason`.

OAuth configured in a server's `index.ts` now gets the `/.well-known/oauth-authorization-server` route for older clients, as `oauth` in module options already did. The module leaves the route to the app when it has its own route file there, and does not proxy an issuer whose metadata is that same root route.
