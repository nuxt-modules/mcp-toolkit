---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Run `enabled` and `toolEnabled` only for the tools a request can reach. A `tools/call` used to check every tool in the catalog to answer for one; it now checks the called tool, and `X-MCP-Tools` checks the tools it names. `tools/list` still checks every tool, and each tool is still checked at most once per request.
