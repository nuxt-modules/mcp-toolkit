---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

An endpoint that puts MCP fields on evlog's wide event now checks the installed `evlog` before it builds. With evlog older than 2.38.0, or not installed, the build stops with `mcp.UNSUPPORTED_EVLOG`, which names the installed version and the fix: upgrade `evlog`, or set `evlog: false` on the endpoint. Before, `nuxt prepare` passed and the bundler failed later with `"getRedactConfig" is not exported by "evlog/dist/toolkit.mjs"`.
