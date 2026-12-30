---
'nitro-mcp-toolkit': patch
'@nuxtjs/mcp-toolkit': patch
---

Validate callback HTTP response status codes (`200`–`599`) and guard response-listener callbacks in the default Node webhook transport so out-of-range callback statuses reject the sender promise cleanly instead of throwing an uncaught `RangeError` during `Response` construction.
