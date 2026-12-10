---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add `messageMethods` to observers, so a `message` hook receives only the JSON-RPC methods it names, and the endpoint reads no other answer. The PostHog observer names `initialize` and `tools/list`, so it no longer parses every tool result a second time. Tracing and `message` observers now also share one parse of each JSON answer. With PostHog and a tracer both on, a 300 KB tool result is answered about 25% faster.
