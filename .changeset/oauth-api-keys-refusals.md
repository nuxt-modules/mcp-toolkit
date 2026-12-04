---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

OAuth servers accept API keys from the app's own store through `apiKeys`, next to signed-in users on the same endpoint. `verify` runs on every request and returns the key's claims, which land on `event.context.oauth` as a token's would, so `authorize`, `scopes` and handlers read people and keys the same way. Keys come in `x-api-key` (or `header`), and with `bearerPrefix` also as `Authorization: Bearer sk_…`. `createMcpOAuth`, `betterAuth()`, `clerk()`, `okta()`, `workos()` and `accounts()` all take it.

```ts
export default defineMcpServer({
  oauth: betterAuth({
    apiKeys: {
      bearerPrefix: 'sk_',
      verify: async (key) => {
        const row = await findApiKey(key)
        return row && { sub: `key:${row.id}`, org_id: row.orgId, scope: row.scopes.join(' ') }
      },
    },
  }),
})
```

Plain `auth` gets the same identity without OAuth: `validate` may return claims instead of `true`, which land on `event.context.oauth`, and `authorize` now runs with `auth` as well as `oauth`. Static `tokens` name no caller, so `authorize` refuses them. The `mcp.AUTHORIZE_WITHOUT_OAUTH` error is renamed `mcp.AUTHORIZE_WITHOUT_AUTH` and raised only when the endpoint has neither.

Requests refused before they reach a definition now answer a JSON-RPC error with a stable `data.code`, such as `unauthorized`, `expired`, `api_key_rejected` or `forbidden`, and a `fix`, instead of `{ "error": "Unauthorized" }`. The status and `WWW-Authenticate` challenge are unchanged. Throw `mcpRefusal({ status, code, message, fix, retryAfter })` from `verify`, `apiKeys.verify` or `authorize` to refuse with your own status and body, such as a `429` with `Retry-After`, and pass `onRefused` to `defineMcpServer` to rewrite refusals, for example to translate them.
