---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add `defineMcpFeedbackTool`, a tool agents call to report a capability no tool provides, a broken or confusing tool, or something that worked well. It provides the description and input schema (required `kind` and `summary`; optional `toolName`, `impact`, `details`, `suggestion` and `task`) and passes each validated report to your `handler`, which can send it anywhere: an issue tracker, chat, logs or an error tracker. It works on every engine and adds no dependency. In Nuxt it is auto-imported in server files.
