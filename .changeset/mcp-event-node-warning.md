---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Outside production, reading `event.node` on an MCP event that no Node.js request serves, such as one from `handler.fetch()` or `createMcpTestClient`, now logs a warning once. It names the replacements: H3 v1 helpers such as `getRequestURL(event)` and `getHeader(event, name)`, and on Nuxt 4 with Nitro 2 the event helpers of `nuxt/server`, read `event.node` and throw there. Read `event.url` and `event.req.headers` instead, and call `useRuntimeConfig()` without an event. `event.node` stays `undefined`, as before.
