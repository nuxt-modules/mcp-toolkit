---
"@nuxtjs/mcp-toolkit": patch
---

Send `useMcpElicitation()` requests on the stream of the request being handled, so `form()`, `confirm()` and `url()` no longer hang. They previously went to the client's standalone SSE stream, which the client opens only after `connect()` returns, and which a client may not open at all: a request sent before that stream existed was dropped, and the tool call waited until it timed out.
