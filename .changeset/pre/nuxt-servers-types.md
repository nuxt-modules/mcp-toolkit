---
"@nuxtjs/mcp-toolkit": patch
"nitro-mcp-toolkit": patch
---

Named imports from `nitro-mcp-toolkit/servers`, such as `import { adminMcp } from 'nitro-mcp-toolkit/servers'`, now typecheck in Nuxt server code. The module adds the generated declaration of every endpoint to Nuxt's server types, which previously never included it. `mcp()` also returns its endpoint's `exportName`.
