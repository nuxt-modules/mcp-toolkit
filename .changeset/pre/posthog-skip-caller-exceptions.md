---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

`posthog()` no longer sends an `$exception` when a tool throws an error with a 4xx status, such as a `404` for an unknown ID. These are the caller's mistakes, not server failures, and they filled PostHog error tracking. The call is still sent as a failed `$mcp_tool_call` with `$mcp_error_status`.
