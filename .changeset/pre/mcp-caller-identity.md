---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

evlog and PostHog now attribute MCP calls to your users when the endpoint knows the token's `sub` is your app's user ID: with `accounts()`, `betterAuth()`, `clerk()`, `workos()`, or the new `oauth: { subjectIsUserId: true }`. evlog records it as `userId`, the field evlog's Better Auth integration and PostHog drain read, and PostHog uses it as the distinct ID with no person properties. Service tokens, API keys, app tokens and `client_credentials` tokens (whose `sub` is their `client_id` or `azp`) are recorded as `mcp.caller` in evlog and stay anonymous in PostHog. Observers read the same value as `operation.caller`.

evlog no longer records `mcp.auth.subject`, because a provider's subject can be an email address. A subject shaped like an email is never recorded.
