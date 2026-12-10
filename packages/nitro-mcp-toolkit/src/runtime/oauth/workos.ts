import { configError } from '../errors.ts'
import { envValue } from './env.ts'
import { assertAbsoluteHttpUrl } from '../oauth-url.ts'
import type {
  McpOAuthApiKeys,
  McpOAuthOptions,
  McpOAuthServiceToken,
  McpOAuthSetup,
} from '../oauth.ts'

export interface WorkOSOAuthOptions {
  /**
   * The MCP URL configured as a Resource Indicator in WorkOS, or its path on
   * the site's origin. Defaults to the route of the `mcp()` serving it.
   */
  resource?: string
  /** AuthKit issuer URL. Defaults to `WORKOS_AUTHKIT_ISSUER`. */
  issuer?: string
  /** Replaces the advertised scopes, which default to those the definitions declare. */
  scopes?: string[]
  /** Advertised beside the scopes the definitions declare. */
  extraScopes?: string[]
  /** Static bearer tokens for callers that cannot sign in. Runtime only: not in module options. */
  serviceTokens?: McpOAuthServiceToken[]
  /** API keys accepted beside access tokens. Runtime only: not in module options. */
  apiKeys?: McpOAuthApiKeys
}

/** WorkOS Connect access tokens bound to this MCP resource. */
export function workos(
  options: WorkOSOAuthOptions,
): McpOAuthSetup & Pick<McpOAuthOptions, 'serviceTokens' | 'apiKeys'> {
  const value = options.issuer ?? envValue(['WORKOS_AUTHKIT_ISSUER'])
  if (!value) {
    throw configError(
      'mcp.INVALID_WORKOS_CONFIG',
      '`workos` needs `issuer`, or `WORKOS_AUTHKIT_ISSUER`.',
    )
  }
  const issuer = assertAbsoluteHttpUrl(value, '`workos.issuer`').href.replace(/\/+$/, '')
  return {
    ...(options.resource ? { resource: options.resource } : {}),
    issuer,
    // AuthKit's `sub` is the WorkOS user ID, or the app's own with Standalone Connect.
    subjectIsUserId: true,
    jwt: { jwks: `${issuer}/oauth2/jwks` },
    ...(options.scopes ? { scopes: options.scopes } : {}),
    ...(options.extraScopes ? { extraScopes: options.extraScopes } : {}),
    ...(options.serviceTokens ? { serviceTokens: options.serviceTokens } : {}),
    ...(options.apiKeys ? { apiKeys: options.apiKeys } : {}),
  }
}
