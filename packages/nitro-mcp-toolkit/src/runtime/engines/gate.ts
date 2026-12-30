import { configError } from '../errors.ts'
import type { H3Event } from 'h3'
import type { McpAuthCredentials, McpAuthOptions, McpEngineAuthOptions } from '../auth.ts'
import type { McpEngineSpec } from '../engine.ts'

const MAX_TOKEN_LENGTH = 4096

/** h3-mcp's own refusal body, `{ error }`. @internal */
export function jsonError(
  status: number,
  error: string,
  headers?: Record<string, string>,
): Response {
  return Response.json({ error }, { status, headers })
}

/** A `400` with H3's error body, as the toolkit's own request checks answer. @internal */
export function badRequest(message: string): Response {
  return Response.json({ statusCode: 400, message }, { status: 400 })
}

/** The schemes and API key header `auth` reads, with h3-mcp's defaults. @internal */
export function credentialSources(auth: Pick<McpAuthOptions, 'schemes' | 'header'> | undefined) {
  return {
    schemes: new Set(auth?.schemes ?? ['bearer', 'api-key']),
    header: (auth?.header ?? 'x-api-key').trim().toLowerCase(),
  }
}

function normalizeOrigin(origin: string): string | undefined {
  if (origin === 'null') return 'null'
  if (!URL.canParse(origin)) return undefined
  const url = new URL(origin)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password)
    return undefined
  return url.origin
}

function hasUnsafeChallengeChar(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code <= 32 || code === 34 || code === 92 || code === 127) return true
  }
  return false
}

/** A URL that can sit inside a quoted `WWW-Authenticate` parameter. */
function challengeUrl(url: string): string {
  const normalized = URL.canParse(url) ? new URL(url).href : undefined
  if (
    !normalized ||
    !/^https?:\/\//.test(normalized) ||
    hasUnsafeChallengeChar(url) ||
    hasUnsafeChallengeChar(normalized)
  )
    throw configError('mcp.INVALID_AUTH_OPTIONS', `Invalid auth resourceMetadataUrl: ${url}`)
  return normalized
}

/** Whether a presented value `b` equals the secret `a`. @internal */
export function constantTimeEqual(a: string, b: string): boolean {
  // Loops over `b` only, so timing reveals neither a shared prefix nor `a`'s length.
  let mismatch = a.length ^ b.length
  for (let index = 0; index < b.length; index++)
    mismatch |= (index < a.length ? a.charCodeAt(index) : 0) ^ b.charCodeAt(index)
  return mismatch === 0
}

function isValidToken(token: string): boolean {
  if (!token || token.length > MAX_TOKEN_LENGTH) return false
  for (let index = 0; index < token.length; index++) {
    const code = token.charCodeAt(index)
    if (code < 32 || code === 127) return false
  }
  return true
}

/**
 * The `WWW-Authenticate` challenge a `401` carries for these options, as
 * h3-mcp writes it.
 *
 * @internal
 */
export function authChallenge(auth: McpEngineAuthOptions | undefined): string {
  const { schemes, header } = credentialSources(auth)
  const metadataUrl = auth?.resourceMetadataUrl && challengeUrl(auth.resourceMetadataUrl)
  return [
    ...(schemes.has('bearer')
      ? [
          metadataUrl
            ? `Bearer realm="mcp", resource_metadata="${metadataUrl}"`
            : 'Bearer realm="mcp"',
        ]
      : []),
    ...(schemes.has('api-key') ? [`ApiKey realm="mcp", header="${header}"`] : []),
  ].join(', ')
}

/**
 * Origin allow-listing and bearer / API key authentication, answered the way
 * h3-mcp answers them, for engines that have no such gate of their own.
 * Resolves to `undefined` when the request may proceed.
 *
 * @internal
 */
export function createGate(
  spec: Pick<McpEngineSpec, 'origin' | 'auth' | 'anonymous'>,
): (event: H3Event) => Promise<Response | undefined> {
  const origin = spec.origin && {
    allow: new Set(
      (spec.origin.allow ?? []).map((entry) => {
        const normalized = normalizeOrigin(entry)
        if (!normalized)
          throw configError('mcp.INVALID_ORIGIN', `Invalid origin allowlist entry: ${entry}`)
        return normalized
      }),
    ),
    allowMissing: spec.origin.allowMissing ?? true,
    validate: spec.origin.validate,
  }

  const auth = spec.auth && spec.auth.enabled !== false ? spec.auth : undefined
  const { schemes, header } = credentialSources(auth)
  if (!/^[a-z0-9-]+$/.test(header))
    throw configError('mcp.INVALID_AUTH_OPTIONS', `Invalid auth header name: ${auth?.header}`)
  const metadataUrl = auth?.resourceMetadataUrl && challengeUrl(auth.resourceMetadataUrl)
  if (metadataUrl && !schemes.has('bearer'))
    throw configError(
      'mcp.INVALID_AUTH_OPTIONS',
      'Auth resourceMetadataUrl requires the bearer scheme',
    )
  const tokens = auth?.tokens?.map((token) => token.trim()).filter(Boolean)
  if (auth && !tokens?.length && !auth.validate)
    throw configError(
      'mcp.INVALID_AUTH_OPTIONS',
      'Auth requires at least one token or validate callback',
    )
  const challenge = authChallenge(auth)

  function credentials(event: H3Event): McpAuthCredentials | undefined {
    if (schemes.has('bearer')) {
      const match = /^bearer\s+(.+)$/i.exec(event.req.headers.get('authorization')?.trim() ?? '')
      const token = match?.[1]?.trim()
      if (token) return { scheme: 'bearer', token }
    }
    if (schemes.has('api-key')) {
      const token = event.req.headers.get(header)?.trim()
      if (token) return { scheme: 'api-key', token }
    }
    return undefined
  }

  return async (event) => {
    if (origin) {
      const raw = event.req.headers.get('origin')?.trim()
      if (!raw) {
        if (!origin.allowMissing) return jsonError(403, 'Missing Origin header', { vary: 'origin' })
      } else {
        const normalized = normalizeOrigin(raw)
        if (!normalized) return jsonError(403, 'Invalid Origin header', { vary: 'origin' })
        if (!origin.allow.has(normalized) && !(await origin.validate(normalized, event)))
          return jsonError(403, `Forbidden Origin: ${normalized}`, { vary: 'origin' })
      }
    }

    if (!auth || spec.anonymous?.(event)) return undefined
    const presented = credentials(event)
    if (presented && isValidToken(presented.token)) {
      if (tokens?.some((token) => constantTimeEqual(token, presented.token))) return undefined
      if (auth.validate && (await auth.validate(presented, event))) return undefined
    }
    return jsonError(401, 'Unauthorized', { 'www-authenticate': challenge })
  }
}
