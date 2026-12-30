---
"@nuxtjs/mcp-toolkit": minor
---

Automatically contribute `/.well-known/ai-catalog.json`, `<route>/server-card`, `<route>`, and optional `websiteUrl` discovery links to `nuxt-agent-discovery` via its `agent-discovery:extend` hook for servers with `discovery: true` on non-static builds. Also fix `<route>/deeplink` under a non-root `app.baseURL` so server name lookup and generated Cursor/VS Code install URLs work on both Nitro 2 and Nitro 3.
