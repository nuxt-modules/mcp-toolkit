---
'nitro-mcp-toolkit': major
'@nuxtjs/mcp-toolkit': major
---

`betterAuth()` no longer advertises `offline_access` in the protected-resource metadata and the `401` challenge. The MCP specification says resource servers SHOULD NOT advertise it, because refresh tokens aren't a resource requirement; clients request it when the authorization server's metadata lists it. List `offline_access` in Better Auth's OAuth provider `scopes` so it keeps issuing refresh tokens:

```ts
const { resource, scopes_supported = [] } = mcpAdmin.oauth!.metadata

mcp({ resource, scopes: ['offline_access', ...scopes_supported] })
```

Pass `extraScopes: ['offline_access']` to `betterAuth()` to keep the previous behavior.
