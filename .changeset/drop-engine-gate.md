---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Remove `gate` from the experimental `McpEngineHandler` contract. A custom engine now returns only `handle` and `notify`. The endpoint runs origin and authentication itself before it refuses an unknown `X-MCP-Tools` name, instead of asking the engine to serve the request once more.
