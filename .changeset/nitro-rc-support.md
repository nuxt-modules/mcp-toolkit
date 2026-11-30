---
"nitro-mcp-toolkit": minor
---

Support Nitro `3.0.261103-rc`, the release Nuxt 4.7 requires when an app opts into Nitro v3. npm now installs the toolkit next to it, and development servers rebuild when a definition file appears. The release candidates no longer generate types, so the module stops writing extra export names into them: only `mcp` is typed in `nitro-mcp-toolkit/servers`, on every Nitro 3 release. Import other servers from their handler id, such as `import adminMcp from '#mcp/admin-mcp/handler'`.
