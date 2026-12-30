---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

One trace ID now identifies an MCP call in every destination. Observers receive it as `operation.traceId`: the trace of the call's span, or the trace in the client's `_meta.traceparent` when nothing records spans. The `evlog()` observer writes it as the wide event's `traceId`, the `posthog()` observer sends it as `$trace_id` on tool calls, exceptions, resource reads and feedback, and feedback reports carry it as `traceId`. To find the logs, analytics events and feedback for a slow span, search for its trace ID.

A feedback report's `traceId` used to be the client's trace. When the request is traced, it is now the trace of the server's span, which links to the client's trace.
