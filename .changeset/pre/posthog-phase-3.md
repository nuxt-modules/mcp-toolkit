---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

The PostHog observer now also sends `$mcp_tools_list` with the listed tool names, `$mcp_resource_read` with the scrubbed resource URI (never the body), and `$mcp_initialize` when a 2025-revision client connects, so PostHog's "MCP clients" insight and its listed-but-never-called query work. `posthog(client, { payloads: true })` sends each tool call's arguments as `$mcp_parameters` and its result as `$mcp_response`, after PostHog's redaction: credential keys are replaced, strings are scrubbed, media is replaced with placeholders, and each event stays under 100 KB.

Observers can define a `message` hook, which receives every JSON-RPC message an endpoint answered, with its params, its result or error, and its legacy session.
