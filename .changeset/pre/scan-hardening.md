---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Harden request handling found by a security review.

- On an endpoint without legacy sessions, origin and authentication now run before the cancellation guard reads the request body, so an unauthenticated caller can't make the endpoint buffer a body when `limits.maxBodySize` is lifted.
- Tracing no longer reads more than 4 MiB of a body before authentication, records no spans for a batch over `limits.maxBatchSize`, and marks notifications in a refused request as failed instead of successful.
- The SDK engine applies `limits.maxBatchSize` (default `50`, answered with `413`) before dispatching a batch, and counts `subscriptions/listen` streams across requests to one endpoint, so its 1024-subscription limit holds.
- `session: true` now caps legacy sessions at 1000, as documented. Set `maxSessions` to change it.
- `evlog({ result: true })` applies `redact` rules inside a tool result's JSON text, including the text the toolkit generates from a returned object, instead of only to `structuredContent`.
