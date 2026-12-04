---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add `accounts()` (`nitro-mcp-toolkit/oauth/accounts`, re-exported as `@nuxtjs/mcp-toolkit/oauth/accounts`) to sign MCP clients in with the app's own users.

The endpoint becomes a small OAuth 2.1 authorization server: RFC 8414 metadata, client ID metadata documents, dynamic registration, PKCE S256, a consent page per client, and access tokens bound to the endpoint's URL. It reads the signed-in user from the app's session and sends signed-out users to its login page, so any provider the app already signs in with, such as GitHub through `nuxt-auth-utils` or Better Auth, works here too. It keeps no storage: everything it issues is encrypted under a key that the Nuxt module derives from `appSecret` (`NUXT_APP_SECRET`), so it needs no new environment variable. With bare Nitro, pass `secret` or set `NITRO_MCP_OAUTH_SECRET`; `secret` may also be a function that returns it on first use. The scopes a client can receive are the ones definitions declare, and `authorize` applies to these tokens as to any other.

```ts
import { defineMcpServer } from 'nitro-mcp-toolkit'
import { accounts } from 'nitro-mcp-toolkit/oauth/accounts'

// server/mcp/index.ts
export default defineMcpServer({
  oauth: accounts({
    login: '/login',
    user: async (event) => (await getUserSession(event)).user, // any session, with a `sub`
    consent: '/oauth/consent', // optional: your own consent page
  }),
})
```

Without `consent`, the endpoint serves a plain built-in consent page. With it, the browser goes to the app's page, which reads an `McpConsentRequest` from `<route>/oauth/consent?request=<id>` and posts the decision back as a form. `mcp()` mounts the authorization server under the endpoint's route (`/mcp/oauth/*`), with its RFC 8414 document at `/.well-known/oauth-authorization-server/mcp`. Each endpoint is its own issuer, so tokens, codes and registered clients never carry over between endpoints. Clients whose metadata document declares `token_endpoint_auth_method: private_key_jwt`, such as agents connected through Vercel Connect, sign every token request with a key from their `jwks` or `jwks_uri`. A grant lasts 30 days from the client's last refresh. Consent is remembered per account, client and scope, so a client asking for more scopes sees the consent page again, and tokens carry only the scopes granted, never scope claims from the session. Pass `fetch` to fetch metadata documents and `jwks_uri` through a client that resolves and pins public addresses. `McpOAuth` gains an optional `routesHandler` for composed routes that mount it themselves.
