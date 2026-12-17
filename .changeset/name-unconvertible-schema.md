---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Name the definition whose schema cannot be converted to JSON Schema. One such `inputSchema`, for example a Valibot schema with a `toLowerCase` action, made `tools/list` answer `Internal error` for every tool, with nothing logged. `createMcpHandler` now refuses it with `mcp.INVALID_DEFINITIONS`, naming the definition, its file, the field and the library's reason.
