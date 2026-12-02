---
'@nuxtjs/mcp-toolkit': major
---

`oauth` is no longer a module option. Configure OAuth in the server's `index.ts` with `defineMcpServer({ oauth })`, where adapters such as `betterAuth()`, `clerk()`, `okta()` and `workos()`, `verify` and `authorize` all work. Nuxt now fails at startup when `mcp.oauth` or `mcp.servers.<name>.oauth` is set in `nuxt.config.ts`.

```ts [server/mcp/index.ts]
import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'
import { betterAuth } from '@nuxtjs/mcp-toolkit/oauth/better-auth'

export default defineMcpServer({ oauth: betterAuth() })
```
