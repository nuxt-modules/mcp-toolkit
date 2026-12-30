import { configError } from './errors.ts'
import { envValue } from './oauth/env.ts'

/** Loopback hosts as `URL.hostname` writes them, which keeps an IPv6 address's brackets. @internal */
export const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const SITE_URL_ENV = ['NUXT_PUBLIC_SITE_URL', 'NUXT_SITE_URL', 'NITRO_PUBLIC_SITE_URL'] as const

export function assertAbsoluteHttpUrl(value: string, label: string, allowQuery = false): URL {
  let url: URL

  try {
    url = new URL(value)
  } catch {
    throw configError('mcp.INVALID_OAUTH_URL', `${label} is not an absolute URL.`)
  }

  if (url.username || url.password) {
    throw configError('mcp.INVALID_OAUTH_URL', `${label} cannot include credentials.`)
  }

  if (url.hash || (!allowQuery && url.search)) {
    throw configError('mcp.INVALID_OAUTH_URL', `${label} cannot include a query or fragment.`)
  }

  const loopback = LOOPBACK_HOSTS.has(url.hostname)

  if (url.protocol === 'http:') {
    if (!loopback) {
      throw configError(
        'mcp.INVALID_OAUTH_URL',
        `${label} must be HTTPS, except on a loopback host in development.`,
      )
    }
  } else if (url.protocol !== 'https:') {
    throw configError('mcp.INVALID_OAUTH_URL', `${label} must be an http(s) URL.`)
  }

  return url
}

/**
 * The deployment's public origin, read from configuration and never from the
 * request's `Host`, which a client controls: the site URL, then Vercel's
 * production or branch domain, then `localhost` in development.
 */
function siteOrigin(): string {
  for (const name of SITE_URL_ENV) {
    const value = envValue([name])
    if (value) return assertAbsoluteHttpUrl(value, `\`${name}\``).origin
  }

  const vercelEnv = envValue(['VERCEL_ENV'])
  const vercel =
    vercelEnv === 'production'
      ? envValue(['VERCEL_PROJECT_PRODUCTION_URL'])
      : vercelEnv === 'preview'
        ? envValue(['VERCEL_BRANCH_URL', 'VERCEL_URL'])
        : undefined
  if (vercel) return assertAbsoluteHttpUrl(`https://${vercel}`, 'The Vercel domain').origin

  if (envValue(['NODE_ENV']) === 'development')
    return `http://localhost:${envValue(['PORT', 'NITRO_PORT', 'NUXT_PORT']) ?? '3000'}`

  throw configError(
    'mcp.UNKNOWN_SITE_ORIGIN',
    'An OAuth URL is a path, but the public origin it is relative to is not configured.',
  )
}

/** A path such as `/mcp` is on this site's origin; anything else is taken as written. */
export function onSiteOrigin(value: string): string {
  return value.startsWith('/') && !value.startsWith('//')
    ? new URL(value, siteOrigin()).href
    : value
}

export function normalizeUrl(value: string, label: string): string {
  const url = assertAbsoluteHttpUrl(value, label)
  return url.href.replace(/\/+$/, '') || url.origin
}

function wellKnown(kind: string, value: string, label: string): URL {
  const url = assertAbsoluteHttpUrl(value, label)
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '')

  return new URL(`/.well-known/${kind}${path}`, url.origin)
}

/**
 * Insert `/.well-known/oauth-protected-resource` between the origin and the
 * resource path, as RFC 9728 specifies for a resource identifier that has a
 * path component.
 */
export function protectedResourceMetadataUrl(resource: string): URL {
  return wellKnown('oauth-protected-resource', resource, '`resource`')
}

/**
 * Insert `/.well-known/oauth-authorization-server` between the origin and the
 * issuer path, as RFC 8414 specifies when the issuer identifier has a path
 * (Okta custom authorization servers, Auth0 with a custom domain path, …).
 */
export function authorizationServerMetadataUrl(issuer: string): URL {
  return wellKnown('oauth-authorization-server', issuer, '`issuer`')
}

/** Where an issuer's metadata may be: RFC 8414 first, then OpenID discovery. */
export function issuerMetadataUrls(issuer: string): URL[] {
  return [
    authorizationServerMetadataUrl(issuer),
    new URL(`${issuer}/.well-known/openid-configuration`),
  ]
}
