---
"@nuxtjs/mcp-toolkit": patch
---

A server with `discovery: false` is no longer advertised elsewhere. `/llms.txt` listed every server, and `install: true` mounted `<route>/deeplink` and `<route>/badge.svg` for every server, so both published the URL of a server such as `admin: { discovery: false }`.

Each server in `mcp.servers` now takes `llms` and `install`. They inherit the top-level values, except on a server with `discovery: false`, where both default to `false`. Set them on that server to advertise it anyway:

```ts
export default defineNuxtConfig({
  mcp: {
    install: true,
    servers: {
      default: {},
      admin: { discovery: false }, // not in /llms.txt, no install routes
      partners: { discovery: false, llms: true, install: true },
    },
  },
})
```

Install routes stay off by default, unlike 0.x, which always served them: set `install: true` to keep `<InstallButton>` and README badges working after upgrading.
