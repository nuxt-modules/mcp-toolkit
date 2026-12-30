---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Define the toolkit's own errors with an evlog error catalog. The `mcp.*` errors documented at https://mcp-toolkit.nuxt.dev/1.x/reference/errors keep their JSON-RPC codes, HTTP statuses, messages and `data`. In an app that uses evlog 2.39 or later, they register next to the app's own catalogs: `findErrorDefinition('mcp.INSUFFICIENT_SCOPE')` and `listErrorDefinitions()` from `evlog/catalog` return them. evlog stays an optional peer dependency; the catalog code the toolkit needs is bundled.
