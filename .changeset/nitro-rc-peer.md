---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Support Nitro `3.0.261103-rc`, the release Nuxt 4.7 requires when an app opts into Nitro v3. npm now installs the toolkit next to it, `mcp()` typechecks as a module of that release, and development servers rebuild when a definition file appears, on that release and in Nuxt 4.7 with Nitro v3. The release candidates no longer generate types, so on them only `mcp` is typed in `nitro-mcp-toolkit/servers`; import other servers from their handler id, such as `import adminMcp from '#mcp/admin-mcp/handler'`. Nitro 2 keeps typing every generated export.
