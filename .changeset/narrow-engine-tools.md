---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Hand the h3-mcp engine only the called tool for a 2026-07-28 `tools/call`, instead of the whole catalog. h3-mcp resolved and searched every tool on each request, so a call's cost grew with the number of tools; a call on a 5,000-tool endpoint now takes about a quarter of the time. Listing, 2025-revision requests and the SDK engine are unchanged.
