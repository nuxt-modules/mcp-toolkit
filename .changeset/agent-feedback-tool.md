---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add `defineMcpFeedbackTool`, a tool agents call to report a missing, broken or confusing tool. It provides the description and input schema (`task`, `kind`, `impact`, `description`, `toolName`) and passes each validated report to your `handler`, which can send it anywhere: an issue tracker, chat, logs or an error tracker. It works on every engine and adds no dependency. In Nuxt it is auto-imported in server files.
