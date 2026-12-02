---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

`authorize` can return the scopes a user may use instead of `true`. A call then needs its scopes in both the token and that list, so a demoted user loses a scope on their next request even with an unexpired token. `event.context.oauth.scope` holds only the scopes in both, and a scope `authorize` leaves out is refused without an `insufficient_scope` challenge, since signing in again can't grant it.

```ts
export default defineMcpServer({
  oauth: accounts({ login: '/login', user }),
  authorize: async ({ sub }) => ((await isAdmin(sub)) ? ['read', 'admin'] : ['read']),
})
```

With `accounts()` or `github()`, the consent page also shows and grants only those scopes. These endpoints log a warning at startup when definitions declare scopes and `authorize` is missing, because every signed-in user can then receive every scope.
