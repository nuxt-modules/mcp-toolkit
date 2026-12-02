---
"nitro-mcp-toolkit": major
"@nuxtjs/mcp-toolkit": major
---

OAuth `resource` is now optional under `mcp()` and in a server's `index.ts`: it defaults to the endpoint's route on the site's public origin. The origin comes from `NUXT_PUBLIC_SITE_URL`, `NUXT_SITE_URL` or `NITRO_PUBLIC_SITE_URL`, then on Vercel from `VERCEL_PROJECT_PRODUCTION_URL` in production and `VERCEL_BRANCH_URL` in previews, then `http://localhost:$PORT` in development. It is never read from the request's `Host` header. With none of these, the server refuses to start with `mcp.UNKNOWN_SITE_ORIGIN`. A path in `resource`, `issuer` or `jwt.jwks`, such as `'/mcp'`, resolves on the same origin. `createMcpHandler` still requires `resource`.

```ts
export default defineMcpServer({
  oauth: { issuer: 'https://auth.example.com' },
})
```

The provider adapters no longer require `resource`, and `betterAuth()` takes no arguments for a Better Auth instance on the same site: the issuer defaults to the site origin and the key set to `/api/auth/jwks`. `issuer`, `basePath` and `jwks` override them.

```ts
export default defineMcpServer({ oauth: betterAuth() })
```

Breaking: `betterAuth()` now returns JWT options checked by the toolkit's own verifier (`at+jwt`, `exp`, `sub`, `azp`, audience, no `cnf`) instead of a `verify` callback that called `better-auth`, so `better-auth` is no longer a peer dependency and the adapter works in `nuxt.config.ts`. Its `issuer` and `jwks` are now optional. Any JWT whose `azp` claim is present but empty or not a string is refused.
