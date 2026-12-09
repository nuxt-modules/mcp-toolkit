---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Convert each tool's input schema to JSON Schema once per endpoint instead of on every `tools/list` request. Listing 1,000 tools no longer runs 1,000 schema conversions per request; the advertised schemas are unchanged.
