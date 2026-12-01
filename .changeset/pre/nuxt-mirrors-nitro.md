---
"@nuxtjs/mcp-toolkit": minor
---

`@nuxtjs/mcp-toolkit` now exposes every `nitro-mcp-toolkit` runtime subpath, so a Nuxt app needs only this one package. The new `@nuxtjs/mcp-toolkit/testing`, `@nuxtjs/mcp-toolkit/engines/sdk` and `@nuxtjs/mcp-toolkit/install` entries join `/server`, `/evlog`, `/otel`, `/vercel` and `/oauth/*`. `@modelcontextprotocol/client`, `@modelcontextprotocol/server` and `better-auth` are listed as optional peers, for the subpaths that need them.

```ts
import { createMcpTestClient } from '@nuxtjs/mcp-toolkit/testing'
import { sdkEngine } from '@nuxtjs/mcp-toolkit/engines/sdk'
```

Server auto-imports now cover every function and constant the toolkit exports, including `defineMcpObserver`, `mcpHooksObserver`, `defineMcpEngine`, `protectedResourceMetadataUrl`, `authorizationServerMetadataUrl` and `MODERN_PROTOCOL_VERSION`, and every `Mcp*` type, such as `McpObserver` and `McpOperationEnd`. New helpers and types are picked up as they ship. MCP specification types such as `CallToolResult` stay explicit imports.
