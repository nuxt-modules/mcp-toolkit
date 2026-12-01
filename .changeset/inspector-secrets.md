---
"@nuxtjs/mcp-toolkit": patch
---

Keep MCP Inspector credentials out of places other people can read. `mcp.inspector.headers` are passed to the Inspector through a config file only your OS user can read, instead of process arguments any local user can list, and the file is deleted when the Inspector stops. The DevTools **Open Inspector** action no longer carries the Inspector's session token, which DevTools exposed to any client reaching its RPC; when the Inspector prints one, the dev server terminal logs a link that includes it.
