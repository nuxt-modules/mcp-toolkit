---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Observability now reports how large each result is. `McpOperationEnd` and `mcp:tool:called` carry `responseBytes`, the UTF-8 size of the result as JSON, and `estimatedResponseTokens`, that size divided by 4 and rounded up. The size is measured once per operation, the same way on the h3-mcp and SDK engines, and is absent when the handler threw or was refused.

The built-in integrations record it without any capture option: OpenTelemetry spans as `mcp.response.bytes` and `mcp.response.estimated_tokens`, evlog wide events as `mcp.response.bytes` and `mcp.response.estimated_tokens`, and PostHog `$mcp_tool_call` and `$mcp_resource_read` events as `$mcp_response_bytes` and `$mcp_response_estimated_tokens`. With PostHog `payloads`, an event whose `$mcp_response` was shortened to fit the 100 KB limit now carries `$mcp_response_truncated: true`, while `$mcp_response_bytes` still reports the full size.
