---
"@nuxtjs/mcp-toolkit": patch
---

Accept another protocol engine in the Nuxt `createMcpHandler`. Its second argument is now typed like the root `createMcpHandler`, so `createMcpHandler(options, { engine: sdkEngine })` typechecks in a Nuxt app. `{ extensionPlugins }` is typed as before.
