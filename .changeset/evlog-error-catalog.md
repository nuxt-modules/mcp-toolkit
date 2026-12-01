---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Define the toolkit's own errors with an evlog error catalog. `mcp.INSUFFICIENT_SCOPE` and `mcp.OUTPUT_SCHEMA_MISMATCH` keep their JSON-RPC codes, HTTP statuses and `data`, and now register with evlog like an app's catalogs: `findErrorDefinition('mcp.INSUFFICIENT_SCOPE')` and `listErrorDefinitions()` from `evlog/catalog` return them. `evlog` (`^2.39.0`) moves from an optional peer dependency to a dependency.
