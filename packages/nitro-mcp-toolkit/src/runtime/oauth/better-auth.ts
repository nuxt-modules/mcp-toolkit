import type {
  McpOAuthApiKeys,
  McpOAuthOptions,
  McpOAuthServiceToken,
  McpOAuthSetup,
} from '../oauth.ts'

export interface BetterAuthOAuthOptions {
  /** This MCP endpoint. Defaults to the route of the `mcp()` serving it. */
  resource?: string
  /**
   * The `iss` of Better Auth's access tokens: its JWT plugin's `jwt.issuer`
   * when set, otherwise its base URL, which includes `basePath`.
   *
   * @default basePath on this site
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
  /** Advertised beside the scopes the definitions declare. */
  extraScopes?: string[]
  /** Static bearer tokens for callers that cannot sign in. Runtime only: not in module options. */
  serviceTokens?: McpOAuthServiceToken[]
  /** API keys accepted beside access tokens. Runtime only: not in module options. */
  apiKeys?: McpOAuthApiKeys
}

/**
 * Better Auth OAuth provider JWT access tokens (`at+jwt`, with `azp`) from
 * this site. Session and proof-bound tokens are rejected.
 */
export function betterAuth(
  options: BetterAuthOAuthOptions = {},
): McpOAuthSetup & Pick<McpOAuthOptions, 'serviceTokens' | 'apiKeys'> {
  const basePath = (options.basePath ?? '/api/auth').replace(/\/+$/, '')

  return {
    ...(options.resource ? { resource: options.resource } : {}),
    issuer: options.issuer ?? (basePath || '/'),
    // Better Auth's OAuth provider sets `sub` to its own user ID.
    subjectIsUserId: true,
    jwt: { jwks: options.jwks ?? `${basePath}/jwks`, typ: 'at+jwt', requiredClaims: ['azp'] },
    ...(options.scopes ? { scopes: options.scopes } : {}),
    ...(options.extraScopes ? { extraScopes: options.extraScopes } : {}),
    ...(options.serviceTokens ? { serviceTokens: options.serviceTokens } : {}),
    ...(options.apiKeys ? { apiKeys: options.apiKeys } : {}),
  }
}
