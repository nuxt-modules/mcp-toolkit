---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Send the server's `description`, `icons` and `websiteUrl` in the `io.modelcontextprotocol/serverInfo` `_meta` of every 2026-07-28 result on the default h3-mcp engine. They were left out, so modern clients saw only `name`, `version` and `title`, while 2025 clients got all of them from `initialize`. An empty `icons` list is still left out. The SDK engine already sent them.
