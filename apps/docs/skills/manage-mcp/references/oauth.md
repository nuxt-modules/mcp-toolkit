# OAuth — 1.0

Contents:

- Connect an authorization provider
- Configure JWT verification
- Require scopes on definitions
- Configure OAuth per endpoint
- Use provider connectors
- Support enterprise-managed authorization
- Use a live verifier when needed
- Verify the deployed flow

## Connect an authorization provider

The toolkit acts as the OAuth **resource server**. Your authorization provider handles login, client registration, consent, and access-token issuance. MCP clients discover that provider through the endpoint's protected-resource metadata. See the [MCP authorization model](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).

Configure the provider to issue access tokens for the MCP resource URL. Browser session cookies and tokens issued for another API are not interchangeable with those tokens.

## Configure JWT verification

Configure OAuth in the server's `index.ts`, and set the site's public URL in `NUXT_PUBLIC_SITE_URL`. `oauth` is not a `nuxt.config.ts` option; the module refuses it there.

```ts [server/mcp/index.ts]
import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpServer({
  oauth: { issuer: 'https://auth.example.com' },
})
```

`resource` defaults to the endpoint route on the public origin: `NUXT_PUBLIC_SITE_URL` or `NITRO_PUBLIC_SITE_URL`, then Vercel's production domain (branch URL in previews), then `http://localhost:$PORT` in development. It is never read from the `Host` header. Without an origin the server fails with `mcp.UNKNOWN_SITE_ORIGIN`. A path in `resource`, `issuer` or `jwt.jwks` resolves on the same origin; a composed route (`createMcpHandler`) must pass `resource`.

The module mounts RFC 9728 metadata at `/.well-known/oauth-protected-resource/mcp` for this resource. An authentication failure returns a 401 challenge pointing to that metadata.

Set `subjectIsUserId: true` when the provider's `sub` is the app's user ID, so the evlog and PostHog observers attribute calls to it (`betterAuth()`, `clerk()`, `workos()` and `accounts()` do this already; `okta()` sets `userIdClaim: 'uid'` instead, since Okta's `sub` is the login, and a token without the claim stays anonymous; a token whose `sub` equals its `client_id` or `azp` counts as a service); leave it off when `sub` can be an email. Verification checks the signature, issuer, resource audience, expiry, and a nonempty subject. Issuer must equal `issuer`; audience defaults to `resource`. The JWKS comes from the issuer's RFC 8414 or OpenID metadata (whose `issuer` must match) unless `jwt.jwks` pins it; several issuers need `jwt.jwks`. An `authorizedParties` allowlist adds a client check and does not replace audience validation. `auth` and `oauth` cannot coexist on the same server.

These URLs are configuration, not credentials. Keep provider secrets in the authorization service. The toolkit does not issue access tokens.

When neither the endpoint nor the application uses OAuth/JWT helpers, Nitro production builds omit the toolkit's unused `jose` files. `jose` remains an installed package dependency; distinguish deployment bundle size from installation size.

## Require scopes on definitions

```ts [server/mcp/tools/whoami.ts]
import { z } from 'zod'
import { defineMcpTool } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpTool({
  description: 'Read the verified user identifier',
  scopes: ['profile:read'],
  annotations: { readOnlyHint: true, openWorldHint: false },
  outputSchema: z.object({ userId: z.string() }),
  handler: (event) => {
    const userId = event.context.oauth?.sub
    if (!userId) throw new Error('A verified user is required.')
    return { userId }
  },
})
```

The endpoint advertises the union of its definitions' `scopes` in metadata and the 401 challenge; `extraScopes` on `oauth` adds to it and `oauth.scopes` replaces it. Never advertise `offline_access` (the MCP spec says servers SHOULD NOT): list it on the authorization server, such as Better Auth's plugin `scopes`, and clients request it from there. `handler.oauth.scopes` maps each advertised or declared scope to the names of the definitions requiring it, for consent pages. `handler.oauth.metadata` is the protected-resource document it serves (`resource`, `authorization_servers`, `scopes_supported`); pass those to a same-app authorization server such as Better Auth instead of rebuilding them. `scopes` on a definition requires every named scope on each invocation. Scope claims come from verified `scope` or `scp`. Checks also protect resource-template enumeration and resource/prompt completion callbacks.

Scoped definitions still appear in the authenticated catalog. Protect an endpoint separately when its metadata is sensitive. Authentication and authorization run for the current request; application queries must also enforce ownership and tenant boundaries.

## Serve public definitions next to OAuth

`anonymous: true` next to `oauth` serves requests that carry no credential. They list everything and call only definitions with `public: true`; `authorize` does not run for them and `event.context.oauth` is `undefined`. A presented but refused token, or any other `Authorization` header, still answers `401`.

```ts [server/mcp/index.ts]
export default defineMcpServer({ oauth: betterAuth(), anonymous: true })
```

```ts [server/mcp/tools/search-docs.ts]
export default defineMcpTool({ public: true, description: 'Search public docs', handler: () => search() })
```

- A private tool called without a token, or without its scopes, returns an `isError` result with `_meta["mcp/www_authenticate"]` (`error="insufficient_scope"`, `resource_metadata`, `scope`) instead of running. That plus `_meta.securitySchemes` on every tool is what makes ChatGPT (OpenAI Apps SDK) offer sign-in.
- A private resource, prompt, or event answers `401` with the challenge (`-32001`, `mcp.SIGN_IN_REQUIRED`). A private template's `list` entries are left out of an anonymous `resources/list`.
- `public` works on `defineMcpTool`, `defineMcpResource`, `defineMcpPrompt`, `defineMcpEvent`, and `feedback()`. `public` with `scopes`, `public` without `anonymous`, and `anonymous` without `oauth` are configuration errors.
- Clients that start sign-in only from an HTTP `401` (Claude, VS Code) never get one on this endpoint; give them a separate endpoint without `anonymous` when they need private tools.

## Configure OAuth per endpoint

Each server's `index.ts` configures its own OAuth. With `admin: { dir: 'mcp-admin' }` in `mcp.servers`:

```ts [server/mcp-admin/index.ts]
import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpServer({
  oauth: { issuer: 'https://auth.example.com' },
  authorize: ({ sub }) => isAdmin(sub),
})
```

The admin resource has its own metadata path, `/.well-known/oauth-protected-resource/mcp/admin`. Configure the provider's resource indicator and token audience for that exact resource.

## Use provider connectors

Connectors return plain OAuth options for `defineMcpServer({ oauth })`.

```ts [server/mcp/index.ts]
import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'
import { betterAuth } from '@nuxtjs/mcp-toolkit/oauth/better-auth'

export default defineMcpServer({ oauth: betterAuth() })
```

Better Auth on the same site needs no options: the issuer is `/api/auth` on the site origin (Better Auth's base URL, unless its JWT plugin sets `jwt.issuer`; then pass the same `issuer`) and the JWKS is `/api/auth/jwks`. Tokens must be `at+jwt` with `azp`, bound to the resource. On the Better Auth side: mount `oauthProviderAuthServerMetadata(auth)` at `server/routes/.well-known/oauth-authorization-server/api/auth.get.ts`, since Nuxt only routes `/api/auth/**` to Better Auth, and keep `offline_access` in the `mcp()` plugin's `scopes`, since a custom list replaces Better Auth's defaults and clients then get no refresh token. In development the server warns once when the issuer's metadata is missing, names another issuer, or offers refresh tokens without `offline_access`.

```ts [server/mcp/index.ts]
import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'
import { clerk } from '@nuxtjs/mcp-toolkit/oauth/clerk'

export default defineMcpServer({ oauth: clerk() })
```

Clerk reads `CLERK_PUBLISHABLE_KEY` or `NUXT_PUBLIC_CLERK_PUBLISHABLE_KEY`. Configure resource-bound access tokens with `aud` matching the MCP resource. A client `azp` allowlist does not replace that requirement.

```ts [server/mcp/index.ts]
import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'
import { okta } from '@nuxtjs/mcp-toolkit/oauth/okta'

export default defineMcpServer({ oauth: okta({ domain: 'acme.okta.com' }) })
```

Okta uses a custom authorization server. Pass `issuer` instead of `domain` for a full custom-server URL. Org-server opaque tokens require a custom resource verifier.

```ts [server/mcp/index.ts]
import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'
import { workos } from '@nuxtjs/mcp-toolkit/oauth/workos'

export default defineMcpServer({ oauth: workos({ issuer: 'https://acme.authkit.app' }) })
```

WorkOS uses Connect access tokens with the MCP resource configured as a Resource Indicator. `WORKOS_AUTHKIT_ISSUER` can supply the issuer. AuthKit session tokens or tokens whose audience is only the environment client ID are refused.

```ts [server/mcp/index.ts]
import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'
import { accounts } from '@nuxtjs/mcp-toolkit/oauth/accounts'

export default defineMcpServer({
  oauth: accounts({ login: '/login', user: async (event) => (await getUserSession(event)).user }),
})
```

`accounts()` makes the endpoint its own authorization server, under `<route>/oauth/*`, with a consent page per client. It reads the app's own session: `user` must return an object with `sub`, and `login` must send the user back to its `redirect` query. Sign-in with GitHub or another provider belongs in the app's own auth (`nuxt-auth-utils`, Better Auth), which `user` reads. `consent: '/oauth/consent'` sends the browser to the app's own page, which reads an `McpConsentRequest` from `<route>/oauth/consent?request=<id>` and submits its `form` (fields plus `action=approve|deny`) as a regular form post; keep that page unframeable. Clients whose metadata document declares `private_key_jwt` (Vercel Connect) must send a signed `client_assertion` on every token request. `app: ({ clientId, clientName }, event) => account | null` turns on the `client_credentials` grant for app tokens (Vercel Connect app connectors): only such signing clients whose document lists `client_credentials` in `grant_types` reach it, `authorize` applies to the returned identity (use a `sub` like `app:<client>`), and no refresh token is issued. Remembered consent covers only the scopes approved; asking for more shows the page again. Access tokens carry only the granted scopes: `scope`/`scp` claims on the session `user` returns are dropped. Metadata documents and `jwks_uri` are fetched with the global `fetch`, which refuses address literals but not hostnames resolving privately; pass `fetch` (a resolving, pinning client) where the runtime allows it. Its key is derived from Nuxt's `appSecret` (`NUXT_APP_SECRET`, generated in dev); with bare Nitro pass `secret` (a string or a function returning one) or set `NITRO_MCP_OAUTH_SECRET`, at least 32 characters. Nothing is stored, so `authorize` is what revokes a user. Full guide: [your own accounts](https://mcp-toolkit.nuxt.dev/1.x/authentication/accounts). Every signed-in user can receive every declared scope unless `authorize` returns the scopes that user may have; the consent page and every call then apply that list.

Connectors configure verification and discovery. Provider login and client registration still need provider-side setup and testing with the intended MCP clients.

## Accept API keys beside OAuth

For keys the app stores (per organization, revocable, rate limited), add `apiKeys: { header?: 'x-api-key', bearerPrefix?: 'sk_', verify(key, event) }` to the OAuth options, adapter, or `accounts()`, in the server `index.ts`. `verify` runs on every request and returns claims with a non-empty `sub` (prefix it, such as `key:<id>`), or `null` to refuse. The claims land on `event.context.oauth`, so `authorize`, `scopes`, and handlers treat keys and people alike; do not add a second endpoint for keys. With `bearerPrefix`, `Authorization: Bearer sk_…` is checked as a key instead of an access token. `serviceTokens` stays for static secrets with fixed claims. Without OAuth, plain `auth.validate` may return the same claims instead of `true`; they also land on `event.context.oauth`, and `authorize` then runs on them (static `tokens` and a bare `true` name no caller, so `authorize` refuses them). `authorize` needs `oauth` or `auth`, otherwise `mcp.AUTHORIZE_WITHOUT_AUTH`.

Refusals before the definitions run (`401`, and `403` from `authorize`) answer a JSON-RPC error with a stable `data.code` and the `WWW-Authenticate` challenge. Throw `mcpRefusal({ status, code, message, fix?, retryAfter? })` from `verify`, `apiKeys.verify`, or `authorize` for an app-specific refusal such as a `429`; `retryAfter` also sets `Retry-After`. `onRefused(refusal, event)` on `defineMcpServer` returns fields to replace, such as a translated `message`; the status and challenge stay, and scope refusals keep their `-32003` error. Full guide: [refusals](https://mcp-toolkit.nuxt.dev/1.x/authentication/hardening#refusals).

## Support enterprise-managed authorization

[Enterprise-Managed Authorization](https://modelcontextprotocol.io/extensions/auth/enterprise-managed-authorization) needs no toolkit code. The client trades an IdP-issued ID-JAG for an access token at the authorization server, and the MCP endpoint verifies that access token as usual.

- Pick an authorization server that accepts ID-JAGs: an Okta custom authorization server (`okta`), WorkOS with Cross App Access enabled (`workos`), or another provider through `jwt`. Clerk and Better Auth don't accept them.
- Set `issuer` to the authorization server, never the enterprise IdP.
- Keep `aud` bound to the MCP resource. Use Okta's `audience` only when its authorization server uses another identifier.

Advertising the extension is optional. On the h3-mcp engine, an `extensions.ts` entry `{ id: 'io.modelcontextprotocol/enterprise-managed-authorization', settings: () => ({}) }` lists it under `capabilities.extensions` in `server/discover`. See [providers](https://mcp-toolkit.nuxt.dev/1.x/authentication/providers#enterprise-managed-authorization).

## Use a live verifier when needed

Opaque tokens and runtime callbacks use `oauth: { issuer, verify }` in the server's `index.ts`, or `oauth: { resource, issuer, verify }` in a manually composed Nuxt route. The verifier must validate resource binding and populate verified claims when scopes or identity are needed. Mount the returned protected-resource metadata as well; manual route composition does not auto-mount it. See the [manual OAuth wiring example](https://mcp-toolkit.nuxt.dev/1.x/servers/composition#oauth-on-a-composed-route).

## Verify the deployed flow

Check unauthenticated rejection and the metadata URL, valid tokens, wrong audience/issuer, expired tokens, missing scopes, and separate users. Then test the real provider login and refresh flow with each intended client. Local JWT verification does not prove provider login or universal client compatibility.

See [authentication examples](https://mcp-toolkit.nuxt.dev/1.x/authentication/overview) and [testing](https://mcp-toolkit.nuxt.dev/1.x/advanced/tooling/testing).
