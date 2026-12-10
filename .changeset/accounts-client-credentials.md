---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

`accounts()` can issue app tokens through the OAuth `client_credentials` grant, which Vercel Connect uses for connectors that act as an application rather than a user. Pass `app`, which receives the client and returns the identity it acts as, or nothing to refuse it:

```ts
accounts({
  login: '/login',
  user: event => getUserSession(event).then(session => session.user),
  // The client ID is the URL of the client's metadata document, as shown on its consent page.
  app: ({ clientId, clientName }) => trustedApps.has(clientId) ? { sub: `app:${clientId}`, name: clientName } : null,
})
```

Only clients whose metadata document declares `private_key_jwt` and `client_credentials` can ask, and every request must carry their signed assertion. `authorize` applies to the identity as it does to a user. The token comes without a refresh token, and the grant is advertised only when `app` is set.
