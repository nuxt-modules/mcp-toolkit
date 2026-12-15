---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add `browserRedirect`, in module options and `defineMcpServer()`, so a browser opening an MCP endpoint is sent to a page with a `302` instead of getting `406 Not Acceptable`. It defaults to `websiteUrl` when that is an `http(s)` URL, and `false` turns it off. Only a `GET` or `HEAD` whose `Accept` includes `text/html` but not `text/event-stream` is redirected, with `Vary: Accept`; MCP clients and the routes beside the endpoint (`server-card`, `deeplink`, `badge.svg`, OAuth) are served as before. A target that is neither a site path nor an `http(s)` URL, such as `//other.example`, fails with `mcp.INVALID_BROWSER_REDIRECT`.
