---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

`createMcpHandler` now serves Nitro 2 routes as well as Nitro 3 ones. The handler accepts an H3 v1 event directly, aborts the request when the client disconnects, and stops reading an event stream nobody listens to. A hand-written Nitro 2 route can `export default createMcpHandler({ tools })`, and a handler imported from `nitro-mcp-toolkit/servers` can be mounted as a Nitro 2 route.

`@nuxtjs/mcp-toolkit/server` no longer wraps `createMcpHandler`: it re-exports the one from `nitro-mcp-toolkit`, so `McpHandler` is the same type in both packages. The handler keeps `fetch`, `oauth`, `definitions` and `notify`.
