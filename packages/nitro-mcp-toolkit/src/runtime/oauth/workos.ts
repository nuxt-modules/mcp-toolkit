import { configError } from '../errors.ts'
import { envValue } from './env.ts'
import { normalizeUrl } from '../oauth-url.ts'
import { connectorOptions } from '../oauth.ts'
import type { McpOAuthConnectorOptions, McpOAuthOptions, McpOAuthSetup } from '../oauth.ts'

export interface WorkOSOAuthOptions extends McpOAuthConnectorOptions {
  /**
   * The MCP URL configured as a Resource Indicator in WorkOS, or its path on
   * the site's origin. Defaults to the route of the `mcp()` serving it.
   */
  resource?: string
  /** AuthKit issuer URL. Defaults to `WORKOS_AUTHKIT_ISSUER`. */
  issuer?: string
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
  const issuer = normalizeUrl(value, '`workos.issuer`')
  return {
    ...connectorOptions(options),
    issuer,
    // AuthKit's `sub` is the WorkOS user ID, or the app's own with Standalone Connect.
    subjectIsUserId: true,
    jwt: { jwks: `${issuer}/oauth2/jwks` },
  }
}
