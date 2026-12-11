---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Strip redundant `$schema` dialect URIs and trivial `propertyNames: { type: "string" }` entries from advertised MCP JSON Schemas across both engines while preserving constrained `propertyNames` rules (such as `pattern` or `enum`) and user-defined fields or example values with those names.
