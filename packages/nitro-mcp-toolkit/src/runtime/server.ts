import { configError } from './errors.ts'
import { assertMcpOAuth, defineMcpAuth } from './auth.ts'
import type { McpOAuth, McpOAuthOptions } from './oauth.ts'
import type { McpHandlerOptions } from './handler.ts'

export type McpServerConfig = Pick<
  McpHandlerOptions,
  | 'name'
  | 'version'
  | 'title'
  | 'description'
  | 'icons'
  | 'websiteUrl'
  | 'browserRedirect'
  | 'instructions'
  | 'era'
  | 'session'
  | 'logging'
  | 'notifications'
  | 'limits'
  | 'origin'
  | 'auth'
  | 'authorize'
  | 'onRefused'
  | 'anonymous'
  | 'toolEnabled'
  | 'observers'
  | 'tracing'
  | 'feedback'
  | 'intent'
  | 'model'
  | 'eventsOptions'
  | 'skills'
> & { oauth?: McpOAuthOptions | McpOAuth }

export function defineMcpServer(config: McpServerConfig): McpServerConfig {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw configError(
      'mcp.INVALID_SERVER_CONFIG',
      'MCP index modules must default-export server configuration.',
    )
  }
  if (config.auth !== undefined && config.auth !== false) defineMcpAuth(config.auth)
  if (config.oauth !== undefined) assertMcpOAuth(config.oauth)
  if (config.oauth !== undefined && config.auth !== undefined)
    throw configError('mcp.AUTH_CONFLICT', 'MCP auth and oauth cannot both be configured.')
  return config
}
