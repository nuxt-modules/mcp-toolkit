---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Errors now explain themselves to the model, the same way on every engine, and follow the MCP specification. Throw the errors you already use in Nitro, Nuxt or H3, or evlog's `createError`; the toolkit has no error class of its own to learn.

A tool that throws evlog's `createError` sends its `why`, `fix` and `link` to the model after `[status] message`:

```text
[402] Payment failed
Why: The card was declined
Fix: Ask the user for another card
More info: https://example.com/errors/payment
```

A resource or prompt that throws a 4xx error (`createError({ status: 404 })`, `HTTPError`, or evlog) now answers `-32602` with its message, and a resource adds its `uri` to `data`, as the specification requires for a missing resource. Other errors stay `-32603` with the message kept on the server.

`McpJsonRpcError` is no longer exported: a tool's failures are `isError` results, and the protocol errors the specification describes are raised by the toolkit. Those carry a stable `id`, `why`, `fix` and `link` in `data`; a missing scope is `mcp.INSUFFICIENT_SCOPE`, documented at https://mcp-toolkit.nuxt.dev/1.x/reference/errors.
