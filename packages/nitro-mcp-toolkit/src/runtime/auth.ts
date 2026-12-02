import { configError } from './errors.ts'
import type { H3Event } from 'h3/generic'
import { isMcpOAuth, oauthBuild, oauthServer } from './oauth.ts'
import type { McpOAuth, McpOAuthOptions } from './oauth.ts'

export type McpAuthScheme = 'bearer' | 'api-key'

/** The credential a request presented, as `validate` receives it. */
export interface McpAuthCredentials {
  scheme: McpAuthScheme
  token: string
}

/** Bearer token or API key authentication for an endpoint. */
export interface McpAuthOptions {
  /** @default true */
  enabled?: boolean
  /** @default ['bearer'] */
  schemes?: McpAuthScheme[]
  /** Static tokens accepted as-is. */
  tokens?: string[]
  /** Return `true` to accept the credential. Runs when no static token matched. */
  validate?: (credentials: McpAuthCredentials, event: H3Event) => boolean | Promise<boolean>
  /** Header carrying an API key. */
  header?: string
  /** RFC 9728 metadata URL carried on the `401` challenge. */
  resourceMetadataUrl?: string
}

/** Accept OAuth options or a prepared resource server; refuse anything that would serve a public endpoint. */
export function assertMcpOAuth(oauth: McpOAuthOptions | McpOAuth): void {
  if (
    typeof oauth !== 'object' ||
    oauth === null ||
    (isMcpOAuth(oauth)
      ? typeof oauth[oauthBuild] !== 'function' ||
        typeof oauth.auth?.validate !== 'function' ||
        oauth.auth.enabled === false ||
        !oauth.auth.schemes?.includes('bearer') ||
        typeof oauth.metadataHandler !== 'function'
      : !(
          typeof oauth.issuer === 'string' ||
          Array.isArray(oauth.issuer) ||
          typeof oauth[oauthServer] === 'function'
        ) ||
        (oauth.resource !== undefined && typeof oauth.resource !== 'string'))
  ) {
    throw configError(
      'mcp.INVALID_OAUTH',
      'MCP oauth must be OAuth options with an `issuer`, `createMcpOAuth()`, or a provider adapter.',
    )
  }
}

/** Type runtime auth modules and refuse an invalid export before serving requests. */
export function defineMcpAuth(auth: McpAuthOptions): McpAuthOptions {
  if (!auth || typeof auth !== 'object') {
    throw configError(
      'mcp.INVALID_AUTH_MODULE',
      'MCP auth modules must default-export authentication options.',
    )
  }

  return auth
}
