import { configError } from '../errors.ts'
import { envValue } from './env.ts'
import { UpstreamRejected, oauthProxy } from './server.ts'
import type { McpOAuthServer, McpOAuthServerOptions } from './server.ts'

export { upstreamToken } from './server.ts'
export type { McpOAuthServer, McpOAuthServerOptions } from './server.ts'

export interface GitHubOAuthOptions extends McpOAuthServerOptions {
  /** Defaults to `NUXT_OAUTH_GITHUB_CLIENT_ID` or `NITRO_OAUTH_GITHUB_CLIENT_ID`. */
  clientId?: string
  /** Defaults to `NUXT_OAUTH_GITHUB_CLIENT_SECRET` or `NITRO_OAUTH_GITHUB_CLIENT_SECRET`. */
  clientSecret?: string
  /**
   * GitHub OAuth scopes, for classic OAuth apps. GitHub Apps ignore them and
   * grant the permissions set on the app.
   */
  githubScopes?: string[]
}

const API = 'https://api.github.com'
const API_HEADERS = {
  accept: 'application/vnd.github+json',
  'user-agent': 'nitro-mcp-toolkit',
  'x-github-api-version': '2022-11-28',
}

let warned = false

/**
 * Sign MCP clients in with GitHub: `accounts()` with GitHub as the sign-in
 * step. The consent page comes before GitHub's, and nothing is stored: what
 * the endpoint issues is sealed under `secret`. Use a GitHub App with expiring user tokens, so a
 * replayed refresh token is refused by GitHub itself.
 */
export function github(options: GitHubOAuthOptions = {}): McpOAuthServer {
  const clientId =
    options.clientId ?? envValue(['NUXT_OAUTH_GITHUB_CLIENT_ID', 'NITRO_OAUTH_GITHUB_CLIENT_ID'])
  const clientSecret =
    options.clientSecret ??
    envValue(['NUXT_OAUTH_GITHUB_CLIENT_SECRET', 'NITRO_OAUTH_GITHUB_CLIENT_SECRET'])

  if (!clientId || !clientSecret) {
    throw configError(
      'mcp.INVALID_GITHUB_CONFIG',
      '`github` needs a client ID and secret, or `NUXT_OAUTH_GITHUB_CLIENT_ID` and `NUXT_OAUTH_GITHUB_CLIENT_SECRET`.',
    )
  }

  const basic = `Basic ${btoa(`${clientId}:${clientSecret}`)}`

  const { clientId: _id, clientSecret: _secret, githubScopes, ...shared } = options

  return oauthProxy({
    ...shared,
    fallbackSecret: clientSecret,
    provider: {
      id: 'github',
      name: 'GitHub',
      clientId,
      clientSecret,
      authorizeUrl: 'https://github.com/login/oauth/authorize',
      tokenUrl: 'https://github.com/login/oauth/access_token',
      scopes: githubScopes ?? [],
      async profile(accessToken) {
        const response = await fetch(`${API}/user`, {
          headers: { ...API_HEADERS, authorization: `Bearer ${accessToken}` },
        })
        if (response.status === 401)
          throw new UpstreamRejected('GitHub no longer accepts this sign-in.')
        if (!response.ok)
          throw new Error(`[nitro-mcp-toolkit] GitHub /user answered ${response.status}.`)
        const user: unknown = await response.json()
        if (typeof user !== 'object' || user === null || !('id' in user) || !('login' in user))
          throw new Error('[nitro-mcp-toolkit] GitHub /user answered without an id.')
        const { id, login } = user
        const text = (key: string) => {
          const value: unknown = Reflect.get(user, key)
          return typeof value === 'string' && value !== '' ? value : undefined
        }
        if (typeof id !== 'number' || typeof login !== 'string')
          throw new Error('[nitro-mcp-toolkit] GitHub /user answered without an id.')
        const name = text('name')
        const email = text('email')
        const picture = text('avatar_url')
        return {
          sub: `github:${id}`,
          login,
          ...(name ? { name } : {}),
          ...(email ? { email } : {}),
          ...(picture ? { picture } : {}),
        }
      },
      async revoke(accessToken) {
        const response = await fetch(`${API}/applications/${clientId}/token`, {
          method: 'DELETE',
          headers: { ...API_HEADERS, authorization: basic, 'content-type': 'application/json' },
          body: JSON.stringify({ access_token: accessToken }),
        })
        if (!response.ok && response.status !== 404) {
          throw new Error(
            `[nitro-mcp-toolkit] GitHub token revocation answered ${response.status}.`,
          )
        }
      },
      onNonExpiringToken() {
        if (warned) return
        warned = true
        console.warn(
          '[nitro-mcp-toolkit] GitHub issued a user token that never expires. Use a GitHub App with expiring user tokens: without them, an old MCP refresh token keeps working until its grant ends after 30 days.',
        )
      },
    },
  })
}
