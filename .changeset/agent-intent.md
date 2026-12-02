---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add agent intent. Set `intent: true` on a server (`mcp: { intent: true }` in Nuxt, `mcp({ intent: true })` on Nitro, or on `defineMcpServer` and `createMcpHandler`) and every tool advertises an optional `context` argument asking the agent why it is calling the tool. The argument is removed before the tool's input schema validates the call, so strict schemas keep accepting it and handlers never see it, on both engines. Observers receive the text as `operation.intent`, scrubbed of credentials and personal data and cut to 2048 characters; evlog records it as `mcp.tool.intent` on the wide event and OpenTelemetry spans as the `mcp.tool.intent` attribute. `intent: { description }` changes what agents read. Tools that declare their own `context` argument, or whose input schema is a union or `$ref`, are skipped with a warning.

Observers also receive each definition's `description`. Feedback reports are now scrubbed of credential values, URL credentials, phone numbers, IPv4 addresses, card numbers and US Social Security numbers, in addition to tokens and emails.
