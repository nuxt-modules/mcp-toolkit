---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

The MCP spec types the toolkit exports (`CallToolResult`, `ContentBlock`, `GetPromptResult`, `ReadResourceResult`, `InputRequiredResult`, `Icon`, `ToolAnnotations`, `StandardTypedV1`, …) are now declared by the toolkit instead of re-exported from h3-mcp. Their shapes are unchanged, so code that imports them needs no change, and the published declarations reference h3-mcp only for extension plugins.
