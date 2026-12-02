---
'nitro-mcp-toolkit': minor
'@nuxtjs/mcp-toolkit': minor
---

The endpoint's extensions file is now `<dir>/extensions.ts`, and its helper `defineMcpExtensions`, matching the MCP specification's name for protocol extensions:

```ts
// server/mcp/extensions.ts
import { defineMcpExtensions, mcpTasks } from 'nitro-mcp-toolkit'

export default defineMcpExtensions([mcpTasks({ max: 100 })])
```

`plugins.ts` and `defineMcpPlugins` keep working; `defineMcpPlugins` is deprecated. A directory with both an `extensions.ts` and a `plugins.ts` fails the build with `mcp.DUPLICATE_SERVER_FILE`.
