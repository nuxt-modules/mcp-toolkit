import { configError } from '../errors.ts'
import { envValue } from './env.ts'
import type {
  McpOAuthApiKeys,
  McpOAuthOptions,
  McpOAuthServiceToken,
  McpOAuthSetup,
} from '../oauth.ts'

const DEFAULT_AUTH_SERVER = 'default'

export interface OktaOAuthOptions {
  /**
   * This MCP endpoint as a resource identifier: a path on the site's origin,
   * or a URL. Defaults to the route of the `mcp()` serving it. Also the
   * default access-token `aud`; set `audience` if the Okta API uses another.
   *
   * @example '/mcp'
   */
  resource?: string
  /**
   * Okta hostname, not a URL. Builds `https://{domain}/oauth2/{authorizationServerId}`.
   *
   * @example 'acme.okta.com'
   */
  domain?: string
  /**
   * Full custom authorization server issuer.
   *
   * @example 'https://acme.okta.com/oauth2/default'
   */
  issuer?: string
  /**
   * Custom authorization server id when `domain` is set.
   *
   * @default 'default'
   */
  authorizationServerId?: string
  /** Access-token `aud`. Defaults to `resource`. */
  audience?: string | string[]
  /** Replaces the advertised scopes, which default to those the definitions declare. */
  scopes?: string[]
  /** Advertised beside the scopes the definitions declare. */
  extraScopes?: string[]
  /** Static bearer tokens for callers that cannot sign in. Runtime only: not in module options. */
  serviceTokens?: McpOAuthServiceToken[]
  /** API keys accepted beside access tokens. Runtime only: not in module options. */
  apiKeys?: McpOAuthApiKeys
}

function issuerFromDomain(domain: string, authorizationServerId: string): string {
  const host = domain.trim()

  if (host.includes('/') || host.includes(':')) {
    throw configError(
      'mcp.INVALID_OKTA_CONFIG',
      '`okta` `domain` is a hostname (acme.okta.com). Pass `issuer` for a full authorization-server URL.',
    )
  }

  return `https://${host}/oauth2/${authorizationServerId}`
}

/**
 * Okta custom authorization server: JWKS at `{issuer}/v1/keys`, RFC 8414 at
 * the path-style well-known URL. Org authorization servers issue opaque
 * tokens — those still need `createMcpOAuth({ verify })`.
 */
export function okta(
  options: OktaOAuthOptions,
): McpOAuthSetup & Pick<McpOAuthOptions, 'serviceTokens' | 'apiKeys'> {
  if (options.issuer && options.domain) {
    throw configError('mcp.INVALID_OKTA_CONFIG', '`okta` takes `issuer` or `domain`, not both.')
  }

  const authorizationServerId = options.authorizationServerId ?? DEFAULT_AUTH_SERVER
  const fromEnvDomain = envValue(['OKTA_DOMAIN'])
  const issuer =
    options.issuer ??
    (options.domain ? issuerFromDomain(options.domain, authorizationServerId) : undefined) ??
    envValue(['OKTA_ISSUER']) ??
    (fromEnvDomain ? issuerFromDomain(fromEnvDomain, authorizationServerId) : undefined)

  if (!issuer) {
    throw configError(
      'mcp.INVALID_OKTA_CONFIG',
      '`okta` needs `issuer` or `domain`, or `OKTA_ISSUER` / `OKTA_DOMAIN`.',
    )
  }

  const normalized = issuer.replace(/\/+$/, '')

  if (!normalized.includes('/oauth2/')) {
    throw configError(
      'mcp.INVALID_OKTA_CONFIG',
      '`okta` `issuer` must be a custom authorization server (`https://{domain}/oauth2/{id}`). Org-server tokens are opaque.',
    )
  }

  return {
    ...(options.resource ? { resource: options.resource } : {}),
    issuer: normalized,
    // `sub` is the user's login by default, often an email; `uid` is the Okta user ID.
    userIdClaim: 'uid',
    jwt: {
      jwks: `${normalized}/v1/keys`,
      ...(options.audience !== undefined ? { audience: options.audience } : {}),
    },
    ...(options.scopes ? { scopes: options.scopes } : {}),
    ...(options.extraScopes ? { extraScopes: options.extraScopes } : {}),
    ...(options.serviceTokens ? { serviceTokens: options.serviceTokens } : {}),
    ...(options.apiKeys ? { apiKeys: options.apiKeys } : {}),
  }
}
