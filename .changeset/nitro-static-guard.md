---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

`mcp()` now skips static builds itself. On a static preset, or with `nuxt generate`, it logs `/mcp is not served: a static build has no server` and mounts neither the MCP route nor its OAuth metadata routes, so a static deploy no longer ships an endpoint that cannot run. Imports of `nitro-mcp-toolkit/servers` keep resolving.

The Nuxt module relies on this check instead of its own. It also stops adding the endpoint to `llms.txt` and mounting install links for a static build.
