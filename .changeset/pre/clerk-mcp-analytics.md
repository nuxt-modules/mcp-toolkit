---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add `clerkAnalytics()` from `nitro-mcp-toolkit/clerk` and `@nuxtjs/mcp-toolkit/clerk`, an observer that sends tool calls, resource reads, prompt gets, client connections, list requests and auth failures to Clerk's MCP analytics, and stores feedback reports on the Clerk instance. Events from requests that end together share one batch. `clerkFeedback()` stores feedback on Clerk without analytics, through `feedback({ send })`. Calls the `clerk()` adapter verified carry the Clerk user, OAuth client, token and organization IDs. Arguments, results, URIs and error messages are never sent. The `clerk()` adapter with a Clerk client now also keeps an opaque token's ID as `jti` and its organization as `org_id`.
