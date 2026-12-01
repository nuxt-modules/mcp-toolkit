---
"@nuxtjs/mcp-toolkit": minor
---

The Nuxt module no longer sets its own default server name. Servers without a `name` now advertise `nitro-mcp-server`, the same default as `nitro-mcp-toolkit`, instead of `nuxt-mcp-server`. Set `mcp.name` to keep a specific name.
