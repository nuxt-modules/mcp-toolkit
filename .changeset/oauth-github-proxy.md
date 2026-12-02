---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add `accounts()` (`nitro-mcp-toolkit/oauth/accounts`) to sign MCP clients in with the app's own users, and `github()` (`nitro-mcp-toolkit/oauth/github`) to sign them in with GitHub. Both are re-exported under `@nuxtjs/mcp-toolkit/oauth/*`.

The endpoint becomes a small OAuth 2.1 authorization server: RFC 8414 metadata, client ID metadata documents, dynamic registration, PKCE S256, a consent page per client, and access tokens bound to the endpoint's URL. `accounts()` reads the signed-in user from the app's own session and sends signed-out users to its login page; `github()` signs them in with GitHub after the consent page. It keeps no storage: everything it issues is encrypted under `NUXT_MCP_OAUTH_SECRET` (for `github()`, a key derived from the GitHub client secret by default). The scopes a client can receive are the ones definitions declare, and `authorize` applies to these tokens as to any other.

```ts
import { defineMcpServer } from 'nitro-mcp-toolkit'
import { accounts } from 'nitro-mcp-toolkit/oauth/accounts'

// server/mcp/index.ts
export default defineMcpServer({
  oauth: accounts({
    login: '/login',
    user: async (event) => (await getUserSession(event)).user, // any session, with a `sub`
  }),
})
```

Tools read the user's GitHub token with `upstreamToken(event)`; it never reaches the MCP client. Use a GitHub App with expiring user tokens, so GitHub refuses a replayed refresh token. `mcp()` mounts the authorization server under the endpoint's route (`/mcp/oauth/*`), with its RFC 8414 document at `/.well-known/oauth-authorization-server/mcp`. Each endpoint is its own issuer, so tokens, codes and registered clients never carry over between endpoints. `McpOAuth` gains an optional `routesHandler` for composed routes that mount it themselves.
