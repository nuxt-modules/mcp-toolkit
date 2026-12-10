import { configError } from './errors.ts'
import { HTTPError } from 'h3'
import { constantTimeEqual } from './engines/gate.ts'
import {
  assertAbsoluteHttpUrl,
  authorizationServerMetadataUrl,
  issuerMetadataUrls,
  normalizeUrl,
  onSiteOrigin,
  protectedResourceMetadataUrl,
} from './oauth-url.ts'
import { envValue } from './oauth/env.ts'
import { setCaller } from './caller.ts'
import type { H3Event } from 'h3/generic'
import type { McpAuthOptions } from './auth.ts'
import type { McpDefinition } from './definition.ts'
import type { McpHandlerOptions } from './handler.ts'
import type { McpNodeEvent } from './node-event.ts'

export { authorizationServerMetadataUrl, protectedResourceMetadataUrl } from './oauth-url.ts'

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': '*',
  'access-control-max-age': '86400',
  'access-control-expose-headers': 'WWW-Authenticate',
} as const

/**
 * RFC 9728 protected resource metadata. Clients fetch this after a `401` to
 * learn which authorization server issues tokens for this MCP endpoint.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc9728
 */
export interface McpProtectedResourceMetadata {
  readonly resource: string
  readonly authorization_servers: readonly string[]
  readonly bearer_methods_supported: readonly ['header']
  readonly scopes_supported?: readonly string[]
}

/**
 * Claims copied off a verified access token onto `event.context.oauth`.
 * Usual OIDC fields are named; the rest of the JWT payload is passed through.
 */
export interface McpOAuthClaims {
  sub?: string
  iss?: string
  aud?: string | string[]
  exp?: number
  iat?: number
  nbf?: number
  jti?: string
  azp?: string
  org_id?: string
  scope?: string
  name?: string
  email?: string
  email_verified?: boolean
  picture?: string
  [claim: string]: unknown
}

export interface McpOAuthJwtOptions {
  /**
   * JWKS URL of the authorization server. HTTPS, except loopback HTTP in
   * development; a path is on the site's origin. Defaults to the `jwks_uri` the issuer publishes in its RFC
   * 8414 or OpenID metadata, read on the first request; that metadata must
   * name the same issuer.
   *
   * @example 'https://auth.example.com/.well-known/jwks.json'
   */
  jwks?: string
  /**
   * Defaults to `resource`. `false` requires a custom `verify` callback that
   * validates resource binding; `azp` alone is not a resource audience.
   */
  audience?: string | string[] | false
  /** When set, the token's `azp` must be one of these. */
  authorizedParties?: string[]
  /** Required protected-header type, for providers using an access-token JWT profile. */
  typ?: string
  requiredClaims?: string[]
}

export interface McpOAuthOptions {
  /**
   * This MCP endpoint as a resource identifier. HTTPS, except loopback HTTP
   * in development. No query, fragment, or credentials. A path is on the
   * site's configured origin (`NUXT_PUBLIC_SITE_URL`, `NITRO_PUBLIC_SITE_URL`,
   * Vercel, or `localhost` in development), never the request's `Host`.
   * `mcp()` defaults it to its route.
   *
   * @example '/mcp'
   * @example 'https://api.example.com/mcp'
   */
  resource?: string
  /**
   * The authorization server that issues tokens for `resource`: advertised in
   * the resource metadata, required as the token's `iss`, and proxied at the
   * site-root RFC 8414 route for older clients. A list accepts several. A path
   * is on the site's origin, like `resource`.
   *
   * @example 'https://auth.example.com'
   */
  issuer?: string | string[]
  /**
   * Scopes advertised in the resource metadata and the `401` challenge.
   * Defaults to every scope the endpoint's definitions declare, plus
   * `extraScopes`; setting it replaces that list.
   */
  scopes?: string[]
  /**
   * Advertised beside the scopes definitions declare. Leave out `offline_access`:
   * MCP clients ask for it when the authorization server's metadata lists it.
   */
  extraScopes?: string[]
  /**
   * JWT verification. On by default unless only `verify` is given; `{}`
   * verifies against the issuer's published key set.
   */
  jwt?: McpOAuthJwtOptions
  /**
   * Return `true` when the bearer token is valid for this resource. Runs after
   * `jwt` when both are set. Stash extra fields on `event.context.oauth` —
   * auth runs before any tool handler.
   */
  verify?: (token: string, event: H3Event) => boolean | Promise<boolean>
  /**
   * Static bearer tokens accepted beside OAuth access tokens, for callers that
   * cannot sign in, such as an agent or a scheduled job. Each token is read at
   * request time, so it can come from private runtime configuration; an empty
   * value matches nothing. A match skips `jwt` and `verify` and sets `claims`
   * on `event.context.oauth`, so `scopes` and `authorize` apply to it as well.
   *
   * @example
   * ```ts
   * serviceTokens: [{
   *   token: () => useRuntimeConfig().agentToken,
   *   claims: { sub: 'agent', scope: 'reports:read' },
   * }]
   * ```
   */
  serviceTokens?: McpOAuthServiceToken[]
  /**
   * API keys accepted beside OAuth access tokens, such as keys an app stores
   * per organization. `verify` runs on every request and returns the key's
   * claims, which land on `event.context.oauth` as a token's would, so
   * `authorize`, `scopes` and handlers read people and keys the same way.
   * Return `null` to refuse the key, or throw `mcpRefusal()` to refuse it with
   * your own status and body, such as `429` with `retryAfter`.
   *
   * @example
   * ```ts
   * apiKeys: {
   *   bearerPrefix: 'sk_',
   *   verify: async (key) => {
   *     const row = await findApiKey(key)
   *     return row && { sub: `key:${row.id}`, org_id: row.orgId, scope: row.scopes.join(' ') }
   *   },
   * }
   * ```
   */
  apiKeys?: McpOAuthApiKeys
  /**
   * The access token's `sub` is the app's own user ID, as with `betterAuth()`,
   * `clerk()` and `workos()`, which set it. The evlog and PostHog observers then
   * attribute each call to that user, and copy no other claim. A token whose
   * `sub` is its `client_id` or `azp`, as client_credentials tokens are, counts
   * as a service. Leave it off when `sub` can be an email address or another
   * personal detail.
   */
  subjectIsUserId?: boolean
  /**
   * The claim holding the app's user ID when it isn't `sub`, such as Okta's
   * `uid`, which `okta()` sets. Observers attribute each call to that user; a
   * token without the claim, such as a client_credentials token, stays
   * anonymous. Takes precedence over `subjectIsUserId`.
   */
  userIdClaim?: string
  /** @internal Set by `accounts()`, which issues tokens itself. */
  readonly [oauthServer]?: McpOAuthServerFactory
}

export interface McpOAuthServiceToken {
  token: string | (() => string | undefined)
  claims: McpOAuthClaims & { sub: string }
}

export interface McpOAuthApiKeys {
  /**
   * Header carrying the key.
   *
   * @default 'x-api-key'
   */
  header?: string
  /**
   * Bearer tokens that start with this prefix are API keys, checked by
   * `verify` instead of as OAuth access tokens, for clients that can only send
   * `Authorization: Bearer`.
   *
   * @example 'sk_'
   */
  bearerPrefix?: string
  verify: (
    key: string,
    event: H3Event,
  ) =>
    | McpApiKeyClaims
    | null
    | undefined
    | false
    | Promise<McpApiKeyClaims | null | undefined | false>
}

export type McpApiKeyClaims = McpOAuthClaims & { sub: string }

/**
 * The JSON-serializable subset of `McpOAuthOptions`, which `mcp({ oauth })`
 * accepts. JWT connectors return it. Opaque tokens need `verify` in the
 * server index instead.
 */
export type McpOAuthSetup = Omit<
  McpOAuthOptions,
  'jwt' | 'verify' | 'serviceTokens' | 'apiKeys'
> & {
  jwt?: Omit<McpOAuthJwtOptions, 'audience'> & { audience?: string | string[] }
}

/** Options every provider adapter under `nitro-mcp-toolkit/oauth/*` takes. */
export interface McpOAuthConnectorOptions {
  /**
   * This MCP endpoint as a resource identifier: a path on the site's origin,
   * or a URL. Defaults to the route of the `mcp()` serving it.
   *
   * @example '/mcp'
   */
  resource?: string
  /** Replaces the advertised scopes, which default to those the definitions declare. */
  scopes?: string[]
  /** Advertised beside the scopes the definitions declare. */
  extraScopes?: string[]
  /** Static bearer tokens for callers that cannot sign in. Runtime only: not in module options. */
  serviceTokens?: McpOAuthServiceToken[]
  /** API keys accepted beside access tokens. Runtime only: not in module options. */
  apiKeys?: McpOAuthApiKeys
}

/**
 * The connector options that are set. Unset keys stay absent, because `mcp()`
 * refuses `serviceTokens` and `apiKeys` by key.
 *
 * @internal
 */
export function connectorOptions({
  resource,
  scopes,
  extraScopes,
  serviceTokens,
  apiKeys,
}: McpOAuthConnectorOptions) {
  return {
    ...(resource ? { resource } : {}),
    ...(scopes ? { scopes } : {}),
    ...(extraScopes ? { extraScopes } : {}),
    ...(serviceTokens ? { serviceTokens } : {}),
    ...(apiKeys ? { apiKeys } : {}),
  }
}

/** What the metadata handlers read from a request event. */
export interface McpMetadataEvent {
  req: { method: string }
}

/**
 * Key of what the handler needs to build OAuth challenges.
 *
 * @internal
 */
export const oauthChallenge: unique symbol = Symbol.for('nitro-mcp-toolkit.oauth-challenge')

/**
 * Key of the rebuild `createMcpHandler` calls on a prepared server, so it
 * advertises the scopes the handler's definitions declare.
 *
 * @internal
 */
export const oauthBuild: unique symbol = Symbol.for('nitro-mcp-toolkit.oauth-build')

/**
 * Key of the authorization server an endpoint runs itself, such as
 * `accounts()`. It is built once `resource` and the advertised scopes are known.
 *
 * @internal
 */
export const oauthServer: unique symbol = Symbol.for('nitro-mcp-toolkit.oauth-server')

/** @internal */
export interface McpOAuthServerParts {
  verify: (token: string, event: H3Event) => Promise<boolean>
  authorizationServerHandler: (event: McpMetadataEvent) => Promise<Response>
  routesHandler: (event: H3Event | McpNodeEvent) => Promise<Response>
}

/** @internal */
export type McpOAuthServerFactory = (context: {
  resource: string
  scopes: readonly string[]
  authorize?: McpHandlerOptions['authorize']
}) => McpOAuthServerParts

/** @internal */
type McpOAuthBuild = (
  definitions: readonly Pick<McpDefinition, 'name' | 'scopes'>[],
  authorize?: McpHandlerOptions['authorize'],
) => McpOAuth

/** @internal */
interface McpOAuthChallenge {
  /** Absolute URL carried on every `401` `WWW-Authenticate`. */
  resourceMetadataUrl: string
  /** Scopes named in the `401` challenge, when any are advertised. */
  scope?: string
}

export interface McpOAuth {
  /** Path to mount `metadataHandler` on, derived from `resource` per RFC 9728. */
  metadataPath: string
  /** Pass as `auth` to `createMcpHandler`. */
  auth: McpAuthOptions
  /** Serves the RFC 9728 protected resource metadata, with CORS. Nitro 2 events work too. */
  metadataHandler: (event: McpMetadataEvent) => Response
  /**
   * RFC 8414 document of the first issuer, with CORS. Answers `404` when that
   * document is the resource origin's own site-root route, which would proxy itself.
   */
  authorizationServerHandler: (event: McpMetadataEvent) => Promise<Response>
  /**
   * Serves `<resource path>/oauth/*` when this endpoint is its own
   * authorization server, as with `accounts()`.
   */
  routesHandler?: (event: H3Event | McpNodeEvent) => Promise<Response>
  /**
   * Every advertised or declared scope, mapped to the names of the definitions
   * that require it, such as for a consent page. Empty lists for scopes no
   * definition requires; empty for `createMcpOAuth`, which sees no definitions.
   */
  scopes: Readonly<Record<string, readonly string[]>>
  /**
   * The RFC 9728 document `metadataHandler` serves: the resolved `resource`,
   * the issuers in `authorization_servers` and the advertised
   * `scopes_supported`, for an authorization server that must agree with them.
   */
  metadata: McpProtectedResourceMetadata
  /** @internal */
  readonly [oauthChallenge]: McpOAuthChallenge
  /** @internal */
  readonly [oauthBuild]: McpOAuthBuild
}

function corsResponse(body: unknown, status = 200): Response {
  const headers = new Headers(CORS)

  if (status === 204) return new Response(null, { status, headers })

  headers.set('content-type', 'application/json')
  return new Response(JSON.stringify(body), { status, headers })
}

/** @internal */
export function stashClaims(event: H3Event, claims: McpOAuthClaims): void {
  event.context.oauth = claims
}

/**
 * The authorization server's key set could not be read. Answered `503` rather
 * than `401`, which would send clients back to sign in to no effect.
 *
 * @internal
 */
export class OAuthUnavailable extends HTTPError {
  constructor(cause: unknown) {
    super({
      status: 503,
      statusText: 'Service Unavailable',
      message: 'OAuth key set unavailable',
      cause,
    })
  }
}

/** Why `createMcpOAuth` refused a bearer token. It never carries the token or its claims. */
export type McpAuthFailure =
  | 'expired'
  | 'not_yet_valid'
  | 'audience_mismatch'
  | 'issuer_mismatch'
  | 'missing_claim'
  | 'invalid_claim'
  | 'unknown_key'
  | 'invalid_signature'
  | 'malformed'
  | 'proof_bound'
  | 'unauthorized_party'
  | 'verify_rejected'
  | 'api_key_rejected'

/** The reason a request's token was refused, read by observers and the `401` challenge. @internal */
export const authFailures = new WeakMap<object, McpAuthFailure>()

/** RFC 6750 `error_description` for each reason. Fixed text, so nothing from the token is echoed. @internal */
export const authFailureDescriptions: Record<McpAuthFailure, string> = {
  expired: 'The access token has expired.',
  not_yet_valid: 'The access token is not valid yet.',
  audience_mismatch: 'The access token was not issued for this resource.',
  issuer_mismatch: 'The access token was issued by an unexpected authorization server.',
  missing_claim: 'The access token is missing a required claim.',
  invalid_claim: 'The access token has an invalid claim.',
  unknown_key: 'The access token is signed with an unknown key.',
  invalid_signature: 'The access token signature is invalid.',
  malformed: 'The access token is malformed.',
  proof_bound: 'Proof-of-possession access tokens are not supported.',
  unauthorized_party: 'The access token was issued to a client this resource does not accept.',
  verify_rejected: 'The access token was rejected.',
  api_key_rejected: 'The API key was rejected.',
}

/** @internal */
export function refuse(event: H3Event, reason: McpAuthFailure): false {
  authFailures.set(event, reason)
  return false
}

function matchServiceToken(
  serviceTokens: McpOAuthServiceToken[] | undefined,
  token: string,
): McpOAuthServiceToken | undefined {
  return serviceTokens?.find((entry) => {
    const expected = typeof entry.token === 'function' ? entry.token() : entry.token
    return typeof expected === 'string' && expected !== '' && constantTimeEqual(expected, token)
  })
}

// RFC 6749 scope tokens: printable ASCII without space, `"` or `\`, so they fit a quoted challenge.
const SCOPE_TOKEN = /^[\x21\x23-\x5B\x5D-\x7E]+$/

export function challengeScopes(scopes: readonly string[] | undefined): string | undefined {
  const valid = scopes?.filter((scope) => SCOPE_TOKEN.test(scope))
  return valid?.length ? valid.join(' ') : undefined
}

/**
 * What a client finds when it follows `authorization_servers`, checked once in
 * development: setups that verify locally still fail discovery or refresh there.
 */
async function checkAuthorizationServer(issuer: string): Promise<void> {
  const urls = issuerMetadataUrls(issuer).map((url) => url.href)
  for (const url of urls) {
    const response = await fetch(url, { headers: { accept: 'application/json' } }).catch(
      () => undefined,
    )
    if (!response?.ok || !response.headers.get('content-type')?.includes('json')) continue
    const metadata: unknown = await response.json()
    if (typeof metadata !== 'object' || metadata === null) continue
    const advertised: unknown = Reflect.get(metadata, 'issuer')
    const grants: unknown = Reflect.get(metadata, 'grant_types_supported')
    const scopes: unknown = Reflect.get(metadata, 'scopes_supported')
    if (advertised !== issuer)
      console.warn(
        `[nitro-mcp-toolkit] ${url} names the issuer ${JSON.stringify(advertised)}, but this endpoint expects ${issuer}: access tokens will be refused. Set \`issuer\` to the authorization server's issuer.`,
      )
    if (
      Array.isArray(grants) &&
      grants.includes('refresh_token') &&
      Array.isArray(scopes) &&
      !scopes.includes('offline_access')
    )
      console.warn(
        `[nitro-mcp-toolkit] ${issuer} offers refresh tokens but not the \`offline_access\` scope, so MCP clients never request one and must sign in again when their access token expires. Add \`offline_access\` to the authorization server's scopes.`,
      )
    return
  }
  console.warn(
    `[nitro-mcp-toolkit] MCP clients cannot discover the authorization server: no JSON metadata at ${urls.join(' or ')}.`,
  )
}

/**
 * Wire this MCP endpoint as an OAuth 2.1 resource server: RFC 9728 metadata,
 * a `401` that points at it, and JWT or `verify` on every bearer token.
 *
 * This package does not issue tokens. Pair it with an authorization server,
 * or a connector under `nitro-mcp-toolkit/oauth/*` that fills the issuer
 * conventions in for you.
 */
export function createMcpOAuth(options: McpOAuthOptions): McpOAuth {
  return buildMcpOAuth(options, [])
}

/** Whether `oauth` is already a resource server rather than adapter options. @internal */
export function isMcpOAuth(oauth: McpOAuthOptions | McpOAuth): oauth is McpOAuth {
  return oauthChallenge in oauth
}

/**
 * `createMcpOAuth` with the scopes the endpoint's definitions declare, which
 * `createMcpHandler` passes when it is given options or a prepared server.
 *
 * @internal
 */
export function buildMcpOAuth(
  options: McpOAuthOptions,
  definitions: readonly Pick<McpDefinition, 'name' | 'scopes'>[],
  authorize?: McpHandlerOptions['authorize'],
): McpOAuth {
  if (!options.resource) {
    throw configError(
      'mcp.INVALID_OAUTH',
      '`resource` is required outside `mcp()`: pass the endpoint path, such as `/mcp`, or its URL.',
    )
  }
  const resource = normalizeUrl(onSiteOrigin(options.resource), '`resource`')

  const ownServer = options[oauthServer]
  // An endpoint that issues its own tokens is its own issuer.
  const issuers = ownServer
    ? [resource]
    : (typeof options.issuer === 'string' ? [options.issuer] : (options.issuer ?? [])).map(
        (issuer) => normalizeUrl(onSiteOrigin(issuer), '`issuer`'),
      )

  if (issuers.length === 0) {
    throw configError('mcp.INVALID_OAUTH', '`issuer` needs at least one authorization server.')
  }

  for (const entry of options.serviceTokens ?? []) {
    if (typeof entry?.claims?.sub !== 'string' || entry.claims.sub === '') {
      throw configError('mcp.INVALID_OAUTH', 'Each `serviceTokens` entry needs `claims.sub`.')
    }
  }

  const { apiKeys } = options
  if (
    apiKeys &&
    (typeof apiKeys.verify !== 'function' ||
      (apiKeys.bearerPrefix !== undefined &&
        (typeof apiKeys.bearerPrefix !== 'string' || apiKeys.bearerPrefix === '')))
  ) {
    throw configError(
      'mcp.INVALID_OAUTH',
      '`apiKeys` needs a `verify` function, and `bearerPrefix` must be a non-empty string.',
    )
  }

  if (options.jwt?.audience === false && !options.verify) {
    throw configError(
      'mcp.INVALID_OAUTH',
      'Disabling audience validation requires a resource verifier in `verify`.',
    )
  }

  const declared = definitions.flatMap((definition) => definition.scopes ?? [])
  const scopes = options.scopes ?? [...new Set([...declared, ...(options.extraScopes ?? [])])]
  const server = ownServer?.({ resource, scopes, ...(authorize ? { authorize } : {}) })
  const verifyToken = server?.verify ?? options.verify

  // JWT verification is the default; `verify` alone replaces it.
  const configuredJwt = server ? undefined : (options.jwt ?? (options.verify ? undefined : {}))
  const jwt =
    configuredJwt?.jwks === undefined
      ? configuredJwt
      : { ...configuredJwt, jwks: onSiteOrigin(configuredJwt.jwks) }
  if (jwt?.jwks) assertAbsoluteHttpUrl(jwt.jwks, '`jwt.jwks`', true)
  else if (jwt && issuers.length > 1)
    throw configError('mcp.INVALID_OAUTH', 'Several issuers need an explicit `jwt.jwks`.')
  let verifier: Promise<(token: string, event: H3Event) => Promise<boolean>> | undefined
  const verifyJwt = jwt
    ? async (token: string, event: H3Event) => {
        verifier ??= import('./oauth-jwt.ts')
          .then((module) => module.createJwtVerifier(jwt, resource, issuers))
          .catch((error: unknown) => {
            // A failed load, such as a chunk the deployment could not fetch, is retried on the next token.
            verifier = undefined
            throw error
          })
        return (await verifier)(token, event)
      }
    : undefined

  // An issuer whose metadata is this origin's own root route would proxy itself.
  const proxied =
    authorizationServerMetadataUrl(issuers[0]!).href !==
    new URL('/.well-known/oauth-authorization-server', resource).href
      ? issuers[0]
      : undefined

  const required: Record<string, string[]> = {}
  for (const scope of new Set([...scopes, ...declared])) required[scope] = []
  for (const { name, scopes: needed = [] } of definitions)
    if (name) for (const scope of new Set(needed)) (required[scope] ??= []).push(name)
  const metadataUrl = protectedResourceMetadataUrl(resource)
  const metadata: McpProtectedResourceMetadata = Object.freeze({
    resource,
    authorization_servers: Object.freeze(issuers),
    bearer_methods_supported: Object.freeze(['header'] as const),
    ...(scopes.length ? { scopes_supported: Object.freeze([...scopes]) } : {}),
  })

  const auth: McpAuthOptions = {
    schemes: apiKeys ? ['bearer', 'api-key'] : ['bearer'],
    ...(apiKeys ? { header: apiKeys.header ?? 'x-api-key' } : {}),
    resourceMetadataUrl: metadataUrl.href,
    validate: async (credential, event) => {
      const { context } = event
      delete event.context.oauth
      authFailures.delete(event)
      setCaller(event, undefined)
      const service =
        credential.scheme === 'bearer'
          ? matchServiceToken(options.serviceTokens, credential.token)
          : undefined
      if (service) {
        stashClaims(event, { ...service.claims })
        setCaller(event, { id: service.claims.sub, type: 'service' })
        return true
      }
      if (
        apiKeys &&
        (credential.scheme === 'api-key' ||
          (apiKeys.bearerPrefix !== undefined && credential.token.startsWith(apiKeys.bearerPrefix)))
      ) {
        const claims = await apiKeys.verify(credential.token, event)
        if (!claims) return refuse(event, 'api_key_rejected')
        stashClaims(event, { ...claims })
        setCaller(event, { id: claims.sub, type: 'service' })
        return true
      }
      if (credential.scheme !== 'bearer') return false
      if (verifyJwt && !(await verifyJwt(credential.token, event))) return false
      if (verifyToken && !(await verifyToken(credential.token, event)))
        return refuse(event, 'verify_rejected')
      const claims = context.oauth
      const sub = claims?.sub
      if (options.userIdClaim) {
        const id = claims?.[options.userIdClaim]
        if (typeof id === 'string') setCaller(event, { id, type: 'user' })
      } else if (options.subjectIsUserId && typeof sub === 'string')
        // A client_credentials token names its client as `sub` (RFC 9068), so it acts as a service.
        setCaller(event, {
          id: sub,
          type: sub === claims?.client_id || sub === claims?.azp ? 'service' : 'user',
        })
      return true
    },
  }

  const scope = challengeScopes(scopes)
  const proxiedUrl = proxied && authorizationServerMetadataUrl(proxied).href
  let checked = false

  return {
    metadataPath: metadataUrl.pathname,
    auth,
    metadataHandler: (event) => {
      // The check is for an external authorization server; one the endpoint runs itself always agrees.
      if (!server && !checked && envValue(['NODE_ENV']) === 'development') {
        checked = true
        void checkAuthorizationServer(issuers[0]!)
      }
      if (event.req.method === 'OPTIONS') return corsResponse(null, 204)
      return corsResponse(metadata)
    },
    authorizationServerHandler:
      server?.authorizationServerHandler ??
      (proxiedUrl
        ? async (event) => {
            if (event.req.method === 'OPTIONS') return corsResponse(null, 204)
            const response = await fetch(proxiedUrl)
            if (!response.ok)
              return corsResponse({ error: 'authorization_server_unavailable' }, 502)
            return corsResponse(await response.json())
          }
        : async () => new Response(null, { status: 404 })),
    ...(server ? { routesHandler: server.routesHandler } : {}),
    scopes: Object.freeze(required),
    metadata,
    [oauthBuild]: (declaring, authorize) => buildMcpOAuth(options, declaring, authorize),
    [oauthChallenge]: { resourceMetadataUrl: metadataUrl.href, ...(scope ? { scope } : {}) },
  }
}

declare module 'h3' {
  interface H3EventContext {
    oauth?: McpOAuthClaims
  }
}
