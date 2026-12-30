---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add a PostHog MCP Analytics observer. `posthog(client)` from `nitro-mcp-toolkit/posthog` (`@nuxtjs/mcp-toolkit/posthog`) takes the `posthog-node` 6 client your app already creates and sends `$mcp_tool_call` for each tool call, `$exception` for each tool that throws, and `$mcp_feedback` for each agent feedback report, in the schema PostHog's MCP Analytics dashboards read. Add it to `observers` in a server's `index.ts` or `createMcpHandler`. Tool arguments and results are never sent; agent intent, error messages and feedback text are scrubbed of credentials and personal data. Anonymous calls create no person profile; return a person from `identify` to attribute calls to your users. Set `flush: true` on serverless and edge runtimes to flush through `event.waitUntil`.

Observers' request info now carries the server `version`.
