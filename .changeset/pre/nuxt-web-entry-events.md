---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Serve MCP requests on Nuxt 4.7 with Nitro 3 behind a web entry, such as the Vercel preset. Nuxt gives every event an `event.node` there, whose response is a stand-in without `once`, so every POST failed with a 500; MCP endpoints and `accounts()` routes now serve those events from `event.req`. The request body also stays readable when a `nuxt/server` middleware ran first, instead of every call answering with a JSON-RPC parse error.
