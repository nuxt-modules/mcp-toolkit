import { connectorOptions } from '../oauth.ts'
import type { McpOAuthConnectorOptions, McpOAuthOptions, McpOAuthSetup } from '../oauth.ts'

export interface BetterAuthOAuthOptions extends McpOAuthConnectorOptions {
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
    ...connectorOptions(options),
    issuer: options.issuer ?? (basePath || '/'),
    // Better Auth's OAuth provider sets `sub` to its own user ID.
    subjectIsUserId: true,
    jwt: { jwks: options.jwks ?? `${basePath}/jwks`, typ: 'at+jwt', requiredClaims: ['azp'] },
  }
}
