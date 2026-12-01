---
"@nuxtjs/mcp-toolkit": minor
---

The Nuxt module now types `include`, at the top level of `mcp` and in each `mcp.servers` entry, so a layer or module can add generated definitions the way Nitro frameworks do. Each list takes module specifiers: a virtual from `addServerTemplate`, an alias such as `~~/server/generated/tool.ts`, or a path relative to the project root.

```ts
export default defineNuxtConfig({
  modules: ['@nuxtjs/mcp-toolkit'],
  mcp: {
    include: { tools: ['#my-module/search-tool.ts'] },
  },
})
```
