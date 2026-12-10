---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Stamp the server's full identity on tool, resource, prompt and extension results as they are built, instead of parsing and re-serializing every `2026-07-28` response. A server that sets `description`, `icons` or `websiteUrl` no longer pays a second JSON round trip per call, which doubled the time to answer a 300 KB tool result. Clients still receive the same `io.modelcontextprotocol/serverInfo` metadata on every modern result.
