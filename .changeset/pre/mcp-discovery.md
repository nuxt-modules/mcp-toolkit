---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

A new experimental `discovery` option lets MCP clients find your servers from your domain. Each server that sets it gets an MCP Server Card (SEP-2127) at `<route>/server-card` and is listed in an AI Catalog at `/.well-known/ai-catalog.json`. In Nuxt, set it once at the top level and opt a server out with `discovery: false`:

```ts
export default defineNuxtConfig({
  mcp: {
    discovery: true,
    servers: { default: {}, admin: { discovery: false } },
  },
})
```

The card holds the server's identity and URL, derived from its `name`, `version`, `title`, `description`, `icons` and `websiteUrl` and from the request's host. It never lists tools, resources or prompts. With `nitro-mcp-toolkit`, pass `discovery: true` to each `mcp()`, or serve the documents yourself with `mcpServerCardHandler` and `mcpAiCatalogHandler` from `nitro-mcp-toolkit/install`.
