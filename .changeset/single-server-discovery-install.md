---
"@nuxtjs/mcp-toolkit": patch
---

Single-server configs with top-level `mcp: { discovery: false, install: true }` (no `servers` map) now keep `<route>/deeplink` and `<route>/badge.svg` mounted as requested. Servers inside `mcp.servers` with `discovery: false` still do not inherit a top-level `install: true` unless they opt in explicitly.
