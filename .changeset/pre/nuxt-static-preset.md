---
"@nuxtjs/mcp-toolkit": patch
---

A static Nitro preset, such as `nitro.preset: 'static'`, no longer advertises MCP endpoints the build does not serve: `llms.txt` leaves out the MCP Server section and the install routes are not registered, as with `nuxt generate`.
