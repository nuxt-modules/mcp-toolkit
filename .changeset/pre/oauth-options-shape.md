---
"nitro-mcp-toolkit": major
"@nuxtjs/mcp-toolkit": major
---

OAuth takes plain options everywhere. `defineMcpServer({ oauth })`, `createMcpHandler({ oauth })` and `mcp({ oauth })` accept `{ resource, issuer }` directly, and the provider adapters (`betterAuth`, `clerk`, `okta`, `workos`) return those options instead of a prepared server. Pass `serviceTokens` to an adapter instead of spreading it into `createMcpOAuth()`. `createMcpOAuth` remains for code that needs the server before a handler exists.

```ts
export default defineMcpServer({
  oauth: { resource: 'https://example.com/mcp', issuer: 'https://auth.example.com' },
})
```

JWT verification and `jose` now ship as a separate chunk that loads on the first token a server verifies, so a server without OAuth never loads them.

Breaking renames:

- `authorizationServers`, `authorizationServer` and `jwt.issuer` are replaced by one `issuer` (a string, or an array when several issuers sign tokens). The first issuer is advertised to older clients through `/.well-known/oauth-authorization-server`.
- `scopesSupported` is removed. The endpoint advertises every scope its tools, resources and prompts declare, in the protected-resource metadata and the `401` challenge. `extraScopes` adds to that list, and `scopes` replaces it. `betterAuth()` adds `offline_access` and `clerk()` adds `openid`, `profile` and `email` by default.

A handler's `oauth.scopes` maps each advertised or declared scope to the names of the definitions that require it, so a consent page can show what a scope unlocks without a hand-kept list.

A handler created with `oauth` types `handler.oauth` as present, and `authorizationServerHandler` always exists, answering `404` when there is nothing to proxy, so a composed route mounts `handler.oauth.metadataHandler` without non-null assertions.

`jwt.jwks` is now optional: without it, the key set is read from the `jwks_uri` in the issuer's RFC 8414 metadata, falling back to OpenID discovery, and the metadata must name the same issuer. JWT verification is the default unless only `verify` is set. Module options refuse `verify` and `serviceTokens`, which run at request time; configure them in the server's `index.ts`.
