---
'nitro-mcp-toolkit': minor
'@nuxtjs/mcp-toolkit': minor
---

Engines now declare the options they cannot serve in `supports` (`plugins`, `sessions`, `legacyOnly`), and `createMcpHandler` refuses those options with `mcp.UNSUPPORTED_BY_ENGINE` before the engine is created. A custom engine built with `defineMcpEngine` gets the same check by setting a feature to `false`; leaving it out keeps it supported. The error message now names the engine and every refused option, such as `The sdk engine does not support legacy sessions.` The new `McpEngineSupport` type describes the field.
