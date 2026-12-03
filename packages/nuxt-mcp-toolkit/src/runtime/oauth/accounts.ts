import { deriveSecret } from 'nuxt/server'
import { accounts as nitroAccounts } from 'nitro-mcp-toolkit/oauth/accounts'
import type { AccountsOptions, McpOAuthServer } from 'nitro-mcp-toolkit/oauth/accounts'

export type { AccountsOptions, McpAccount, McpConsentRequest, McpOAuthServer } from 'nitro-mcp-toolkit/oauth/accounts'

/**
 * Sign MCP clients in with the app's own accounts. Unless `secret` is given,
 * what the endpoint issues is sealed under a key derived from Nuxt's `appSecret`.
 */
export function accounts(options: AccountsOptions): McpOAuthServer {
  return nitroAccounts({ ...options, secret: options.secret ?? (() => deriveSecret('@nuxtjs/mcp-toolkit:oauth')) })
}
