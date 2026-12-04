---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": patch
---

`betterAuth()` now defaults `issuer` to Better Auth's base path on the site origin, such as `https://example.com/api/auth`. That is the `iss` Better Auth's OAuth provider writes unless its JWT plugin sets `jwt.issuer`. The old default, the bare origin, advertised the wrong authorization server and refused every token. Apps that set `jwt.issuer` to the origin in Better Auth must now pass the same value:

```ts
export default defineMcpServer({ oauth: betterAuth({ issuer: '/' }) })
```

Generated server code imports `nitro-mcp-toolkit` by name. A Nuxt app installed with pnpm without hoisting only has the toolkit as an indirect dependency, so every route answered `500 Cannot find package 'nitro-mcp-toolkit'`. The modules now resolve it from their own install on Nitro 2 and Nitro 3.

A route file under `server/routes/.well-known/oauth-authorization-server/`, such as the path-inserted `api/auth.get.ts`, no longer turns off the toolkit's root `/.well-known/oauth-authorization-server` route. Only an `index` file there replaces it.

In development, the first request for the protected-resource metadata reads the issuer's authorization-server metadata once and warns when clients cannot find it, when it names another issuer, or when it offers refresh tokens without the `offline_access` scope.
