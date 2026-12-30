---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Shorten the built-in `send-feedback` tool description (212 characters) and parameter descriptions so servers with `feedback: true` pass `auditMcpHandler({ strict: true })` without warnings and cut `send-feedback`'s `inputSchema` token footprint in half while keeping every field and validation bound intact. Update the `toAiSdkTools` JSDoc example to use `stepCountIs` from `ai`.
