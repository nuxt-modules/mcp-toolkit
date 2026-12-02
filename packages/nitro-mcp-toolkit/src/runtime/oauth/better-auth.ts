import type { McpOAuthOptions, McpOAuthServiceToken, McpOAuthSetup } from '../oauth.ts'

export interface BetterAuthOAuthOptions {
  /** This MCP endpoint. Defaults to the route of the `mcp()` serving it. */
  resource?: string
  /**
   * The `iss` Better Auth's JWT plugin writes. Defaults to this site's origin,
   * which is also Better Auth's default.
   */
  issuer?: string
  /**
   * Better Auth's base path, where it serves its JWKS.
   *
   * @default '/api/auth'
   */
  basePath?: string
  /**
   * The provider's JWKS endpoint.
   *
   * @default `${basePath}/jwks` on this site
   */
  jwks?: string
  /** Replaces the advertised scopes, which default to those the definitions declare. */
  scopes?: string[]
  /**
   * Advertised beside the scopes the definitions declare.
   *
   * @default ['offline_access']
   */
  extraScopes?: string[]
  /** Static bearer tokens for callers that cannot sign in. Runtime only: not in module options. */
  serviceTokens?: McpOAuthServiceToken[]
}

/**
 * Better Auth OAuth provider JWT access tokens (`at+jwt`, with `azp`) from
 * this site. Session and proof-bound tokens are rejected.
 */
export function betterAuth(
  options: BetterAuthOAuthOptions = {},
): McpOAuthSetup & Pick<McpOAuthOptions, 'serviceTokens'> {
  const basePath = (options.basePath ?? '/api/auth').replace(/\/+$/, '')

  return {
    ...(options.resource ? { resource: options.resource } : {}),
    issuer: options.issuer ?? '/',
    jwt: { jwks: options.jwks ?? `${basePath}/jwks`, typ: 'at+jwt', requiredClaims: ['azp'] },
    ...(options.scopes ? { scopes: options.scopes } : {}),
    extraScopes: options.extraScopes ?? ['offline_access'],
    ...(options.serviceTokens ? { serviceTokens: options.serviceTokens } : {}),
  }
}
