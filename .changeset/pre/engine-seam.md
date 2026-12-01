---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Choose the protocol engine an endpoint runs on. h3-mcp stays the default; an experimental engine on the official MCP TypeScript SDK is available from `nitro-mcp-toolkit/engines/sdk` and needs `@modelcontextprotocol/server` installed.

```ts
import { createMcpHandler } from 'nitro-mcp-toolkit/engines/sdk'

export default createMcpHandler({ tools })
```

File-discovered endpoints take `engine: 'sdk'` in `mcp()` options, or in the Nuxt `mcp` config. Either way the app bundles only the SDK, not h3-mcp's handler. Definitions, authentication, OAuth, scopes, `X-MCP-Tools`, `handler.notify` and the multi-round-trip helpers behave the same on both engines. The SDK engine refuses legacy sessions, `era: 'legacy'` and extension plugins when the handler is created. It acknowledges a batched cancellation that h3-mcp answers with HTTP 400: the SDK serves every request on its own instance, so a cancellation never reaches another caller's request.

Plugins belong to the engine they were written for: with `{ engine, plugins }` on the root `createMcpHandler` they are typed by that engine, and `{ extensionPlugins }` keeps installing h3-mcp plugins. A `plugins.ts` file on an SDK endpoint fails the build. `defineMcpEngine` and the `McpEngine` and `McpCatalog*` types let a third-party engine serve the same catalog; they are experimental.
