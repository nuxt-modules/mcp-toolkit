---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

`okta()` now attributes MCP calls in evlog and PostHog to the Okta user ID in the access token's `uid` claim, never to `sub`, which Okta sets to the user's login (often an email). Tokens without `uid`, such as `client_credentials` tokens, stay anonymous. Other providers can name their user ID claim with the new `oauth: { userIdClaim }` option.
