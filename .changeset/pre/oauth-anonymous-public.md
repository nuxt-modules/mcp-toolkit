---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

An OAuth endpoint can serve some definitions without sign-in. Set `anonymous: true` next to `oauth`, and mark the tools, resources and prompts that work without an account with `public: true`:

```ts
// server/mcp/index.ts
export default defineMcpServer({ oauth: betterAuth(), anonymous: true })

// server/mcp/tools/search-docs.ts
export default defineMcpTool({ public: true, handler: ({ query }) => searchDocs(query) })
```

A request without any credential is then served instead of answered with `401`. It can list every definition and call the public ones, where `event.context.oauth` is `undefined` and `authorize` does not run. A presented token that fails verification still gets `401 invalid_token`, so a client with an expired token refreshes it instead of losing access.

A private tool called without a token, or without its scopes, does not run. It returns an `isError` result whose `_meta["mcp/www_authenticate"]` holds the sign-in challenge, and every tool advertises `_meta.securitySchemes` (`noauth` and `oauth2` for public tools, `oauth2` with its scopes for private ones). Together they make ChatGPT apps built with the OpenAI Apps SDK offer sign-in for that tool. A private resource or prompt answers `401` with the endpoint's challenge (`mcp.SIGN_IN_REQUIRED`, `-32001`), and an anonymous `resources/list` leaves out what private templates enumerate.

`anonymous` without `oauth`, `public` on an endpoint without `anonymous`, and `public` together with `scopes` are configuration errors. `handler.definitions` reports `public: true` on public definitions.
