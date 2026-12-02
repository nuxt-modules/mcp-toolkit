---
'nitro-mcp-toolkit': major
'@nuxtjs/mcp-toolkit': major
---

A handler's `oauth.metadata` is the protected-resource document it serves, with the resolved `resource`, the issuers in `authorization_servers` and the advertised `scopes_supported`. An authorization server in the same app, such as Better Auth, can read those values instead of computing them again:

```ts
import { mcpAdmin } from 'nitro-mcp-toolkit/servers'

const { resource, authorization_servers: [issuer], scopes_supported } = mcpAdmin.oauth!.metadata
```

Breaking: the fields of `McpProtectedResourceMetadata` are now `readonly`, and the document is frozen.
