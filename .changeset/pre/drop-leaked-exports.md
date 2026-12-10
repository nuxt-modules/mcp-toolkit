---
"nitro-mcp-toolkit": major
"@nuxtjs/mcp-toolkit": major
---

Remove two exports nothing used. `@nuxtjs/mcp-toolkit` no longer exports `resolve`, a path helper for the module's own files. `nitro-mcp-toolkit/module` and `nitro-mcp-toolkit/module/nitro2` no longer export the `ResolvedMcpModuleOptions` type; use `McpModuleOptions`.
