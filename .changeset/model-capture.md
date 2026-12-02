---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Record which model made each tool call. With `model: true` on `mcp()`, Nuxt's `mcp` options, `defineMcpServer` or `createMcpHandler`, every tool, the feedback tool included, advertises an optional `llm_model` argument that is removed before validation and never reaches the handler. Observers read `operation.model` as `{ name, source }`, and feedback reports carry `model`. A model the client sends in `_meta`, as Codex does, is read even without the option and wins over the argument. Blank values and `unknown` are dropped. evlog and the built-in spans record `mcp.client.model`, and the PostHog observer sends `$mcp_llm_model` and `$mcp_llm_model_source`, which fill PostHog's model views.
