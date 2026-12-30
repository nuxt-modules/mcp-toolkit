---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

- Shorten the default descriptions for the optional `context` (`intent: true`) and `llm_model` (`model: true`) arguments to concise 8–9 word prompts with neutral model examples, and stop injecting `llm_model` onto `send-feedback` (which still records client `_meta` models when present).
- Coerce string prompt arguments for primitive schema fields (`number`, `integer`, `boolean`, and `null`) before Standard Schema validation in `defineMcpPrompt()`, so schemas using `z.number()` or `z.boolean()` work with spec-compliant MCP clients without `z.coerce.*`.
- Accept `feedback: true` and `feedback: false` in `createMcpHandler()` and `defineMcpServer()`, matching `nuxt.config.ts`, `intent: true`, and `model: true`.
