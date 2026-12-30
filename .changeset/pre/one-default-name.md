---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Servers without a `name` or `version` now take them from the app's `package.json` at build time, on Nitro 2, Nitro 3 and Nuxt alike. The scope is dropped (`@acme/shop` is advertised as `shop`), and when an app serves several endpoints each adds its route without the `mcp` segments, so `/admin/mcp` or the Nuxt server `admin` becomes `shop-admin`. A missing or starter name (`nuxt-app`, `nitro-app`) falls back to `nitro-mcp-server`, which replaces Nuxt's former `nuxt-mcp-server` default; `createMcpHandler` keeps `nitro-mcp-server`. The name reaches clients, llms.txt and install links, so set `name` to advertise something else.
