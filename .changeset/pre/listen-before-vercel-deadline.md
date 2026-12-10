---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

On Vercel, the default engine now ends each `subscriptions/listen` stream with a `complete` result 5 seconds before the function's `maxDuration`, so the client listens again. These streams used to stay open until Vercel killed the invocation, which logged a "Task timed out after 300 seconds" runtime error per stream and dropped the stream's span.
