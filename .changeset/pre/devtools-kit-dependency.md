---
"@nuxtjs/mcp-toolkit": patch
---

Declare `@nuxt/devtools-kit` as a dependency. The development-only DevTools launcher imports it, and with pnpm's strict layout an app could not resolve it from the module, so `nuxt dev` reported `Cannot find package '@nuxt/devtools-kit'` and the MCP Inspector tab never appeared.
