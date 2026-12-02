import { EncryptJWT, base64url, errors, jwtDecrypt } from 'jose'
import { configError } from '../errors.ts'
import { H3Event as Event } from 'h3'
import { isNodeEvent, serveNodeEvent } from '../node-event.ts'
import { oauthServer } from '../oauth.ts'
import { normalizeResource } from '../oauth-url.ts'
import { envValue } from './env.ts'
import type { H3Event } from 'h3/generic'
import type { JWTPayload } from 'jose'
import type { McpNodeEvent } from '../node-event.ts'
import type {
  McpOAuthClaims,
  McpOAuthServerFactory,
  McpOAuthServerParts,
  McpOAuthServiceToken,
} from '../oauth.ts'

/** Who is signed in: `sub` plus any claims `authorize` and tools read from `event.context.oauth`. */
export type McpAccount = McpOAuthClaims & { sub: string }

/** Options every endpoint-issued OAuth server takes beside its sign-in step. */
export interface McpOAuthServerOptions {
  /** This MCP endpoint, which is also the token issuer. Defaults to the route of the `mcp()` serving it. */
  resource?: string
  /**
   * Key material for everything this server issues, at least 32 characters.
   * Defaults to `NUXT_MCP_OAUTH_SECRET` or `NITRO_MCP_OAUTH_SECRET`. Changing it
   * signs every client out.
   */
  secret?: string
  /** Replaces the granted and advertised scopes, which default to those the definitions declare. */
  scopes?: string[]
  /** Granted and advertised beside the scopes the definitions declare. */
  extraScopes?: string[]
  /** Static bearer tokens for callers that cannot sign in, such as a scheduled job. */
  serviceTokens?: McpOAuthServiceToken[]
}

export interface AccountsOptions extends McpOAuthServerOptions {
  /**
   * The app's sign-in page, for someone who is not signed in. A path gets
   * `?redirect=<path to resume>` appended; a function builds the URL from that path.
   *
   * @example '/login'
   */
  login: string | ((returnTo: string) => string)
  /** The user signed in to the app on this request, read from its own session, or nothing. */
  user: (event: H3Event) => McpAccount | null | undefined | Promise<McpAccount | null | undefined>
}

/** OAuth options for an endpoint that issues its own tokens. Pass them to `defineMcpServer({ oauth })`. */
export type McpOAuthServer = McpOAuthServerOptions & {
  readonly [oauthServer]: McpOAuthServerFactory
}

/** What an upstream identity provider needs to say for the server to sign users in with it. */
export interface UpstreamProvider {
  /** Path segment of the callback route: `/oauth/callback/{id}`. */
  id: string
  /** Shown on the consent page. */
  name: string
  clientId: string
  clientSecret: string
  authorizeUrl: string
  tokenUrl: string
  /** Upstream scopes requested on every sign-in. */
  scopes: readonly string[]
  /** Claims for `event.context.oauth`; throws `UpstreamRejected` when the upstream refuses the token. */
  profile: (accessToken: string) => Promise<McpAccount>
  /** Revokes an upstream access token. */
  revoke: (accessToken: string) => Promise<void>
  /** Called when the upstream issues a token without a refresh token. */
  onNonExpiringToken?: () => void
}

/** Thrown by `profile` when the upstream refuses the token or the user. */
export class UpstreamRejected extends Error {}

const upstreamByEvent = new WeakMap<H3Event, string>()

/**
 * The upstream access token behind this request's bearer token, for calling
 * the provider's API from a tool. It never leaves the server.
 */
export function upstreamToken(event: H3Event): string {
  const token = upstreamByEvent.get(event)
  if (!token) {
    throw new Error(
      '[nitro-mcp-toolkit] `upstreamToken()` needs a request authenticated by an upstream provider such as `github()`.',
    )
  }
  return token
}

type Purpose =
  | 'client'
  | 'consent'
  | 'consented'
  | 'approved'
  | 'pending'
  | 'session'
  | 'code'
  | 'access'
  | 'refresh'

interface Upstream {
  accessToken: string
  refreshToken?: string
  /** Epoch seconds. */
  accessExpiresAt?: number
  refreshExpiresAt?: number
}

interface SignedIn {
  account: McpAccount
  upstream?: Upstream
}

// How the server learns who is signed in: the app's own session, or an upstream provider.
interface AccountSource {
  /** Named on the consent page when nobody is signed in yet. */
  name?: string
  /** Upstream permissions listed on the consent page. */
  permissions?: readonly string[]
  current: (event: H3Event) => Promise<SignedIn | undefined>
  /** Signs the user in, then sends the browser to `returnTo`. */
  login: (event: H3Event, returnTo: string) => Promise<Response>
  callbacks?: Record<string, (event: H3Event) => Promise<Response>>
  /** Cookies to clear once a code is issued. */
  signedOut?: string[]
  /** The account to keep on refresh, or nothing when the grant is no longer valid. */
  refresh?: (signedIn: SignedIn) => Promise<SignedIn | undefined>
  revoke?: (accessToken: string) => Promise<void>
}

interface Client {
  clientId: string
  clientName: string
  redirectUris: string[]
  /** CIMD clients are identified by an HTTPS URL; DCR clients registered themselves. */
  metadataDocument: boolean
}

interface AuthorizationRequest {
  client_id: string
  client_name: string
  redirect_uri: string
  code_challenge: string
  state?: string
  scope: string[]
}

interface Grant extends SignedIn {
  client_id: string
  scope: string[]
  /** Epoch seconds after which refreshing stops. */
  expires_at: number
}

interface ClientPayload extends JWTPayload {
  redirect_uris: string[]
  client_name?: string
}
interface ConsentPayload extends JWTPayload {
  request: AuthorizationRequest
  csrf: string
  /** The authorization request's query, to resume it after sign-in. */
  query: string
  /** Who was signed in when the page was shown. */
  account?: string
}
interface ConsentedPayload extends JWTPayload {
  /** The scopes each `{sub} {client_id}` pair was granted with the user's consent. */
  clients: { pair: string; scope: string[] }[]
}
interface ApprovedPayload extends JWTPayload {
  client_id: string
  redirect_uri: string
  code_challenge: string
  scope: string[]
}
interface PendingPayload extends JWTPayload {
  returnTo: string
  verifier: string
}
interface SessionPayload extends JWTPayload, SignedIn {}
interface CodePayload extends JWTPayload {
  grant: Grant
  redirect_uri: string
  code_challenge: string
}
interface RefreshPayload extends JWTPayload {
  grant: Grant
}
interface AccessPayload extends JWTPayload {
  account: McpAccount
  upstream?: string
  client_id: string
  scope?: string
}

const ACCESS_TTL = 600
const CODE_TTL = 60
const FLOW_TTL = 600
const CONSENT_TTL = 60 * 60 * 24 * 365
// Without an upstream refresh lifetime, the grant ends here and the user signs in again.
const GRANT_TTL = 60 * 60 * 24 * 30
const MAX_CONSENTED_CLIENTS = 20
const MAX_BODY = 8192
const CIMD_MAX_BYTES = 5120
const CIMD_TIMEOUT = 10_000
const CIMD_CACHE_TTL = 300_000
const CIMD_CACHE_SIZE = 100

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const DANGEROUS_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'file:', 'blob:'])
const VERIFIER = /^[\w.~-]{43,128}$/
const CONSENT_COOKIE = '__Host-mcp-oauth-consent'
const CSRF_COOKIE = '__Host-mcp-oauth-csrf'
const APPROVED_COOKIE = '__Host-mcp-oauth-approved'
const PENDING_COOKIE = '__Host-mcp-oauth-pending-'
const NOT_ALLOWED = 'This account may not use this MCP server.'

const encoder = new TextEncoder()
const now = () => Math.floor(Date.now() / 1000)

function randomToken(): string {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(32)))
}

async function s256(verifier: string): Promise<string> {
  return base64url.encode(
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))),
  )
}

// One key per purpose, so a value sealed for one use never opens as another.
function keyring(secret: string): (purpose: Purpose) => Promise<Uint8Array> {
  const base = crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveBits'])
  const keys: Partial<Record<Purpose, Promise<Uint8Array>>> = {}
  return (purpose) =>
    (keys[purpose] ??= base.then(
      async (key) =>
        new Uint8Array(
          await crypto.subtle.deriveBits(
            {
              name: 'HKDF',
              hash: 'SHA-256',
              salt: encoder.encode('nitro-mcp-toolkit/oauth-proxy'),
              info: encoder.encode(purpose),
            },
            key,
            256,
          ),
        ),
    ))
}

interface Sealer {
  seal: (purpose: Purpose, payload: JWTPayload, ttl?: number, audience?: string) => Promise<string>
  open: <T extends JWTPayload>(
    purpose: Purpose,
    value: string | null | undefined,
    audience?: string,
  ) => Promise<T | undefined>
}

function createSealer(secret: string, issuer: string): Sealer {
  const keyFor = keyring(secret)
  return {
    async seal(purpose, payload, ttl, audience) {
      const jwt = new EncryptJWT(payload)
        .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
        .setIssuedAt()
      if (ttl !== undefined) jwt.setExpirationTime(now() + ttl)
      jwt.setIssuer(issuer)
      if (audience) jwt.setAudience(audience)
      return jwt.encrypt(await keyFor(purpose))
    },
    async open<T extends JWTPayload>(
      purpose: Purpose,
      value: string | null | undefined,
      audience?: string,
    ) {
      if (!value) return undefined
      try {
        const { payload } = await jwtDecrypt<T>(value, await keyFor(purpose), {
          clockTolerance: 5,
          issuer,
          ...(audience ? { audience } : {}),
        })
        return payload
      } catch (error) {
        if (error instanceof errors.JOSEError) return undefined
        throw error
      }
    },
  }
}

function usableRedirect(value: string): boolean {
  const url = parseUrl(value)
  if (!url || url.hash || url.username || url.password) return false
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
}

function acceptableRedirect(value: string): boolean {
  const url = parseUrl(value)
  return Boolean(
    url && !url.hash && !url.username && !url.password && !DANGEROUS_SCHEMES.has(url.protocol),
  )
}

// Exact match, except that a loopback redirect may use any port (RFC 8252 §7.3).
function matchesRedirect(registered: string, requested: string): boolean {
  if (registered === requested) return true
  const a = parseUrl(registered)
  const b = parseUrl(requested)
  if (!a || !b || a.protocol !== 'http:' || b.protocol !== 'http:') return false
  if (!LOOPBACK_HOSTS.has(a.hostname)) return false
  return (
    a.hostname === b.hostname &&
    a.pathname === b.pathname &&
    a.search === b.search &&
    !b.hash &&
    !b.username &&
    !b.password
  )
}

function parseUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string') return undefined
  try {
    return new URL(value)
  } catch {
    return undefined
  }
}

const IP_LITERAL = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:.]+\])$/i

// A CIMD client ID is an HTTPS URL with a path. The runtime cannot resolve DNS,
// so only hosts that are visibly private are refused.
function metadataDocumentUrl(clientId: string): URL | undefined {
  const url = parseUrl(clientId)
  if (!url || url.protocol !== 'https:' || url.pathname === '/') return undefined
  if (url.username || url.password || url.hash) return undefined
  if (/(?:^|\/)\.{1,2}(?:\/|$)/.test(url.pathname)) return undefined
  const host = url.hostname.toLowerCase()
  if (IP_LITERAL.test(host) || host === 'localhost' || host.endsWith('.localhost')) return undefined
  return url
}

async function readLimited(
  message: { body: ReadableStream<Uint8Array> | null },
  limit: number,
): Promise<string | undefined> {
  if (!message.body) return ''
  const reader = message.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return undefined
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
    ? value
    : undefined
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  )
}

function cookies(request: Request): Map<string, string> {
  const jar = new Map<string, string>()
  for (const part of request.headers.get('cookie')?.split(';') ?? []) {
    const index = part.indexOf('=')
    if (index > 0) jar.set(part.slice(0, index).trim(), part.slice(index + 1).trim())
  }
  return jar
}

function setCookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': '*',
  'access-control-max-age': '86400',
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' },
  })
}

function oauthError(error: string, description: string, status = 400): Response {
  return json({ error, error_description: description }, status)
}

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
}

function page(
  title: string,
  body: string,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#111}h1{font-size:1.4rem}.warn{background:#fff4e5;border:1px solid #f0b46c;padding:.75rem;border-radius:6px}dl{display:grid;grid-template-columns:auto 1fr;gap:.25rem 1rem}dt{color:#555}dd{margin:0;word-break:break-all}form{display:flex;gap:.5rem;margin-top:1.5rem}button{font:inherit;padding:.5rem 1rem;border-radius:6px;border:1px solid #999;background:#fff;cursor:pointer}button[value=approve]{background:#111;color:#fff;border-color:#111}</style></head><body>${body}</body></html>`
  const response = new Response(html, { status, headers: PAGE_HEADERS })
  for (const [name, value] of Object.entries(headers)) response.headers.append(name, value)
  return response
}

function errorPage(message: string, status = 400): Response {
  return page('Sign-in failed', `<h1>Sign-in failed</h1><p>${escapeHtml(message)}</p>`, status)
}

function redirect(location: string, setCookies: string[] = [], status = 302): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store' })
  for (const cookie of setCookies) headers.append('set-cookie', cookie)
  return new Response(null, { status, headers })
}

async function formBody(request: Request): Promise<URLSearchParams | undefined> {
  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))
    return undefined
  const text = await readLimited(request, MAX_BODY)
  return text === undefined ? undefined : new URLSearchParams(text)
}

function secretFrom(
  value: string | undefined,
  id: 'mcp.INVALID_ACCOUNTS_CONFIG' | 'mcp.INVALID_GITHUB_CONFIG',
  name: string,
): string | undefined {
  const secret = value ?? envValue(['NUXT_MCP_OAUTH_SECRET', 'NITRO_MCP_OAUTH_SECRET'])
  if (secret !== undefined && secret.length < 32) {
    throw configError(id, `\`${name}.secret\` must be at least 32 characters.`)
  }
  return secret
}

/**
 * Sign MCP clients in with the app's own accounts. The endpoint becomes an
 * OAuth 2.1 authorization server: a client opens `/oauth/authorize`, the user
 * approves it on a consent page and signs in on `login` if needed, and the
 * client receives tokens bound to this endpoint. Nothing is stored: what it
 * issues is sealed under `secret`.
 */
export function accounts(options: AccountsOptions): McpOAuthServer {
  const secret = secretFrom(options.secret, 'mcp.INVALID_ACCOUNTS_CONFIG', 'accounts')
  if (!secret) {
    throw configError(
      'mcp.INVALID_ACCOUNTS_CONFIG',
      '`accounts` needs a `secret`, or `NUXT_MCP_OAUTH_SECRET`.',
    )
  }
  const { login, user } = options
  return authorizationServer({
    shared: options,
    secret,
    source: () => ({
      async current(event) {
        const account = await user(event)
        if (!account) return undefined
        if (typeof account.sub !== 'string' || account.sub === '') {
          throw new Error(
            '[nitro-mcp-toolkit] `accounts.user` must return an account with a non-empty `sub`.',
          )
        }
        return { account }
      },
      async login(_event, returnTo) {
        const location =
          typeof login === 'function'
            ? login(returnTo)
            : `${login}${login.includes('?') ? '&' : '?'}redirect=${encodeURIComponent(returnTo)}`
        return redirect(location, [], 303)
      },
    }),
  })
}

/**
 * An authorization server that signs users in with an upstream provider.
 *
 * @internal Presets such as `github()` build on it.
 */
export function oauthProxy(
  options: McpOAuthServerOptions & {
    provider: UpstreamProvider
    /** Used when no `secret` is set or configured. */
    fallbackSecret: string
  },
): McpOAuthServer {
  const { provider } = options
  const secret = secretFrom(options.secret, 'mcp.INVALID_GITHUB_CONFIG', provider.id)
  return authorizationServer({
    shared: options,
    secret: secret ?? options.fallbackSecret,
    source: (sealer, issuer) => upstreamSource(provider, sealer, issuer),
  })
}

function upstreamSource(provider: UpstreamProvider, sealer: Sealer, issuer: string): AccountSource {
  const callback = `${issuer}/oauth/callback/${provider.id}`
  const session = `__Host-mcp-oauth-${provider.id}`

  async function exchange(body: Record<string, string>): Promise<Upstream | undefined> {
    const response = await fetch(provider.tokenUrl, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: provider.clientId,
        client_secret: provider.clientSecret,
        ...body,
      }),
    })
    const data: unknown = await response.json().catch(() => undefined)
    if (!response.ok || !isRecord(data) || typeof data.access_token !== 'string') return undefined
    const issuedAt = now()
    if (typeof data.refresh_token !== 'string') provider.onNonExpiringToken?.()
    return {
      accessToken: data.access_token,
      ...(typeof data.refresh_token === 'string' ? { refreshToken: data.refresh_token } : {}),
      ...(typeof data.expires_in === 'number'
        ? { accessExpiresAt: issuedAt + data.expires_in }
        : {}),
      ...(typeof data.refresh_token_expires_in === 'number'
        ? { refreshExpiresAt: issuedAt + data.refresh_token_expires_in }
        : {}),
    }
  }

  async function profile(upstream: Upstream): Promise<McpAccount | undefined> {
    try {
      return await provider.profile(upstream.accessToken)
    } catch (error) {
      if (error instanceof UpstreamRejected) return undefined
      throw error
    }
  }

  return {
    name: provider.name,
    permissions: provider.scopes,
    async current(event) {
      const signedIn = await sealer.open<SessionPayload>('session', cookies(event.req).get(session))
      return (
        signedIn && {
          account: signedIn.account,
          ...(signedIn.upstream ? { upstream: signedIn.upstream } : {}),
        }
      )
    },
    async login(_event, returnTo) {
      const state = randomToken()
      const verifier = randomToken()
      const url = new URL(provider.authorizeUrl)
      url.searchParams.set('client_id', provider.clientId)
      url.searchParams.set('redirect_uri', callback)
      url.searchParams.set('state', state)
      url.searchParams.set('code_challenge', await s256(verifier))
      url.searchParams.set('code_challenge_method', 'S256')
      if (provider.scopes.length) url.searchParams.set('scope', provider.scopes.join(' '))
      const pending = await sealer.seal('pending', { returnTo, verifier }, FLOW_TTL)
      return redirect(url.href, [setCookie(PENDING_COOKIE + state, pending, FLOW_TTL)], 303)
    },
    callbacks: {
      [`/oauth/callback/${provider.id}`]: async (event) => {
        const params = new URL(event.req.url).searchParams
        const state = params.get('state')
        const pending = state
          ? await sealer.open<PendingPayload>(
              'pending',
              cookies(event.req).get(PENDING_COOKIE + state),
            )
          : undefined
        if (!state || !pending) {
          return errorPage(
            'This sign-in expired or was started in another browser. Start again from your MCP client.',
          )
        }
        const code = params.get('code')
        if (!code) return errorPage(`${provider.name} sign-in was not completed.`)
        const upstream = await exchange({
          grant_type: 'authorization_code',
          code,
          redirect_uri: callback,
          code_verifier: pending.verifier,
        })
        const account = upstream && (await profile(upstream))
        if (!upstream || !account) return errorPage(`${provider.name} refused the sign-in.`, 403)
        return redirect(
          pending.returnTo,
          [
            setCookie(PENDING_COOKIE + state, '', 0),
            setCookie(
              session,
              await sealer.seal('session', { account, upstream }, FLOW_TTL),
              FLOW_TTL,
            ),
          ],
          303,
        )
      },
    },
    signedOut: [setCookie(session, '', 0)],
    async refresh({ upstream }) {
      if (!upstream) return undefined
      // An upstream refresh token works once, so replaying an old refresh token fails here.
      const next = upstream.refreshToken
        ? await exchange({ grant_type: 'refresh_token', refresh_token: upstream.refreshToken })
        : upstream
      const account = next && (await profile(next))
      return next && account ? { account, upstream: next } : undefined
    },
    revoke: provider.revoke,
  }
}

function displayName(account: McpAccount): string {
  for (const key of ['name', 'login', 'email']) {
    const value = account[key]
    if (typeof value === 'string' && value) return value
  }
  return account.sub
}

function authorizationServer(options: {
  shared: McpOAuthServerOptions
  secret: string
  source: (sealer: Sealer, issuer: string) => AccountSource
}): McpOAuthServer {
  const { resource, scopes, extraScopes, serviceTokens } = options.shared
  return {
    ...(resource ? { resource } : {}),
    ...(scopes ? { scopes } : {}),
    ...(extraScopes ? { extraScopes } : {}),
    ...(serviceTokens ? { serviceTokens } : {}),
    [oauthServer]: (context) => endpointServer(options.secret, options.source, context),
  }
}

// Each endpoint is its own issuer, with its routes under its own path, so two
// endpoints on one site never accept each other's codes, clients or tokens.
function endpointServer(
  secret: string,
  createSource: (sealer: Sealer, issuer: string) => AccountSource,
  context: Parameters<McpOAuthServerFactory>[0],
): McpOAuthServerParts {
  const { resource } = context
  const issuer = resource
  const base = new URL(resource).pathname.replace(/\/+$/, '')
  const supported = [...context.scopes]
  const sealer = createSealer(secret, issuer)
  const { seal, open } = sealer
  const source = createSource(sealer, issuer)
  const metadataDocuments = new Map<string, { client: Client; expires: number }>()

  async function fetchMetadataDocument(url: URL): Promise<Client | undefined> {
    const cached = metadataDocuments.get(url.href)
    if (cached && cached.expires > Date.now()) return cached.client

    const response = await fetch(url, {
      redirect: 'error',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(CIMD_TIMEOUT),
    }).catch(() => undefined)
    if (!response?.ok) return undefined

    let document: unknown
    try {
      const text = await readLimited(response, CIMD_MAX_BYTES)
      if (text === undefined) return undefined
      document = JSON.parse(text)
    } catch {
      return undefined
    }

    if (!isRecord(document) || document.client_id !== url.href) return undefined
    if (typeof document.client_name !== 'string' || document.client_name.trim() === '')
      return undefined
    const redirectUris = stringList(document.redirect_uris)
    if (!redirectUris?.length || !redirectUris.every(acceptableRedirect)) return undefined
    // A metadata document is public; a secret or private key in it means a broken client.
    if ('client_secret' in document) return undefined
    const keys = isRecord(document.jwks) ? document.jwks.keys : undefined
    if (Array.isArray(keys) && keys.some((key) => isRecord(key) && ('d' in key || 'k' in key)))
      return undefined

    const client: Client = {
      clientId: url.href,
      clientName: document.client_name,
      redirectUris,
      metadataDocument: true,
    }
    if (metadataDocuments.size >= CIMD_CACHE_SIZE) {
      metadataDocuments.delete(metadataDocuments.keys().next().value!)
    }
    metadataDocuments.set(url.href, { client, expires: Date.now() + CIMD_CACHE_TTL })
    return client
  }

  async function resolveClient(clientId: string | null): Promise<Client | undefined> {
    if (!clientId) return undefined
    const url = metadataDocumentUrl(clientId)
    if (url) return fetchMetadataDocument(url)
    const registered = await open<ClientPayload>('client', clientId)
    if (!registered) return undefined
    return {
      clientId,
      clientName: registered.client_name ?? 'Unnamed MCP client',
      redirectUris: registered.redirect_uris,
      metadataDocument: false,
    }
  }

  // Unknown scopes, such as `offline_access`, are dropped rather than refused (RFC 6749 §3.3).
  function grantedScopes(requested: string | null): string[] {
    const asked = requested?.split(' ').filter(Boolean) ?? []
    return asked.length ? supported.filter((scope) => asked.includes(scope)) : [...supported]
  }

  // The requested scopes `authorize` lets this account receive, or nothing when it refuses the account.
  async function allowedScopes(
    account: McpAccount,
    requested: string[],
    event: H3Event,
  ): Promise<string[] | undefined> {
    if (!context.authorize) return requested
    const granted = await context.authorize(account, event)
    if (granted === true) return requested
    if (typeof granted !== 'object' || granted === null) return undefined
    return requested.filter((scope) => granted.includes(scope))
  }

  function clientRedirect(request: AuthorizationRequest, params: Record<string, string>): string {
    const url = new URL(request.redirect_uri)
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
    if (request.state !== undefined) url.searchParams.set('state', request.state)
    url.searchParams.set('iss', issuer)
    return url.href
  }

  async function consented(request: Request): Promise<ConsentedPayload['clients']> {
    const payload = await open<ConsentedPayload>('consented', cookies(request).get(CONSENT_COOKIE))
    return payload?.clients ?? []
  }

  // Issues the code. Reached only after this browser approved the client for this account.
  async function complete(
    signedIn: SignedIn,
    authorization: AuthorizationRequest,
    event: H3Event,
    extraCookies: string[] = [],
  ): Promise<Response> {
    const request = event.req
    const scope = await allowedScopes(signedIn.account, authorization.scope, event)
    if (!scope) {
      return redirect(
        clientRedirect(authorization, { error: 'access_denied', error_description: NOT_ALLOWED }),
        extraCookies,
      )
    }
    const grant: Grant = {
      ...signedIn,
      client_id: authorization.client_id,
      scope,
      expires_at: signedIn.upstream?.refreshExpiresAt ?? now() + GRANT_TTL,
    }
    const code = await seal(
      'code',
      {
        grant,
        redirect_uri: authorization.redirect_uri,
        code_challenge: authorization.code_challenge,
      },
      CODE_TTL,
    )
    const pair = `${signedIn.account.sub} ${authorization.client_id}`
    const remembered = await consented(request)
    const before = remembered.find((entry) => entry.pair === pair)?.scope ?? []
    const approved = [
      { pair, scope: [...new Set([...before, ...scope])] },
      ...remembered.filter((entry) => entry.pair !== pair),
    ].slice(0, MAX_CONSENTED_CLIENTS)
    return redirect(clientRedirect(authorization, { code }), [
      ...extraCookies,
      setCookie(
        CONSENT_COOKIE,
        await seal('consented', { clients: approved }, CONSENT_TTL),
        CONSENT_TTL,
      ),
      setCookie(APPROVED_COOKIE, '', 0),
      ...(source.signedOut ?? []),
    ])
  }

  function consentPage(
    client: Client,
    request: AuthorizationRequest,
    sealed: string,
    csrf: string,
    account: McpAccount | undefined,
  ) {
    const redirectHost = new URL(request.redirect_uri).host
    const loopback = client.redirectUris.every((uri) => {
      const url = parseUrl(uri)
      return !url || url.protocol !== 'https:' || LOOPBACK_HOSTS.has(url.hostname)
    })
    const identity = client.metadataDocument
      ? `<dt>Client</dt><dd>${escapeHtml(new URL(client.clientId).host)}</dd>`
      : '<dt>Client</dt><dd>Registered itself; its name is not verified</dd>'
    const rows = [
      identity,
      `<dt>Sends you back to</dt><dd>${escapeHtml(redirectHost)}</dd>`,
      `<dt>Server</dt><dd>${escapeHtml(resource)}</dd>`,
      request.scope.length ? `<dt>Access</dt><dd>${escapeHtml(request.scope.join(', '))}</dd>` : '',
      account ? `<dt>Signed in as</dt><dd>${escapeHtml(displayName(account))}</dd>` : '',
      source.permissions?.length
        ? `<dt>${escapeHtml(source.name ?? 'Upstream')} access</dt><dd>${escapeHtml(source.permissions.join(', '))}</dd>`
        : '',
    ].join('')
    const warning = loopback
      ? '<p class="warn">This client only receives sign-ins on this computer. Any program running locally can claim its name, so approve only if you started this sign-in yourself.</p>'
      : ''
    const next = account
      ? ''
      : ` You will sign in${source.name ? ` with ${escapeHtml(source.name)}` : ''} next.`
    return page(
      `Connect ${client.clientName}`,
      `<h1>Connect ${escapeHtml(client.clientName)}?</h1><p>${escapeHtml(client.clientName)} wants to use this MCP server as you.${next}</p><dl>${rows}</dl>${warning}<form method="post" action="${escapeHtml(base)}/oauth/authorize"><input type="hidden" name="request" value="${escapeHtml(sealed)}"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><button name="action" value="approve">Approve</button><button name="action" value="deny">Cancel</button></form>`,
      200,
      { 'set-cookie': setCookie(CSRF_COOKIE, csrf, FLOW_TTL) },
    )
  }

  async function authorize(event: H3Event): Promise<Response> {
    const url = new URL(event.req.url)
    const params = url.searchParams
    const client = await resolveClient(params.get('client_id'))
    if (!client) return errorPage('The MCP client is unknown or its metadata could not be read.')

    const redirectUri = params.get('redirect_uri')
    if (
      !redirectUri ||
      !usableRedirect(redirectUri) ||
      !client.redirectUris.some((registered) => matchesRedirect(registered, redirectUri))
    ) {
      return errorPage('The redirect URI does not match one the MCP client registered.')
    }

    const state = params.get('state') ?? undefined
    const refuse = (error: string, description: string) =>
      redirect(
        clientRedirect(
          {
            client_id: client.clientId,
            client_name: client.clientName,
            redirect_uri: redirectUri,
            code_challenge: '',
            scope: [],
            ...(state === undefined ? {} : { state }),
          },
          { error, error_description: description },
        ),
      )

    if (params.get('response_type') !== 'code')
      return refuse('unsupported_response_type', 'Only the authorization code flow is supported.')
    const challenge = params.get('code_challenge')
    if (!challenge || params.get('code_challenge_method') !== 'S256')
      return refuse('invalid_request', 'PKCE with S256 is required.')
    const resourceParam = params.get('resource')
    if (resourceParam !== null && normalizeResourceParam(resourceParam) !== resource)
      return refuse('invalid_target', `This server only issues tokens for ${resource}.`)
    const signedIn = await source.current(event)
    const scope = signedIn
      ? await allowedScopes(signedIn.account, grantedScopes(params.get('scope')), event)
      : grantedScopes(params.get('scope'))
    if (!scope) return refuse('access_denied', NOT_ALLOWED)

    const authorization: AuthorizationRequest = {
      client_id: client.clientId,
      client_name: client.clientName,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      scope,
      ...(state === undefined ? {} : { state }),
    }

    if (signedIn) {
      const approval = await open<ApprovedPayload>(
        'approved',
        cookies(event.req).get(APPROVED_COOKIE),
      )
      // Consent covers the scopes it was given for; asking for more shows the page again.
      const covers = (approvedScopes: string[]) =>
        scope.every((name) => approvedScopes.includes(name))
      const approvedNow =
        approval?.client_id === client.clientId &&
        approval.redirect_uri === redirectUri &&
        approval.code_challenge === challenge &&
        covers(approval.scope)
      const pair = `${signedIn.account.sub} ${client.clientId}`
      const remembered = (await consented(event.req)).find((entry) => entry.pair === pair)
      if (approvedNow || (remembered && covers(remembered.scope))) {
        return complete(signedIn, authorization, event)
      }
    }

    const csrf = randomToken()
    const sealed = await seal(
      'consent',
      {
        request: authorization,
        csrf,
        query: url.search,
        ...(signedIn ? { account: signedIn.account.sub } : {}),
      },
      FLOW_TTL,
    )
    return consentPage(client, authorization, sealed, csrf, signedIn?.account)
  }

  async function decide(event: H3Event): Promise<Response> {
    const request = event.req
    const form = await formBody(request)
    const consent = await open<ConsentPayload>('consent', form?.get('request'))
    const csrf = form?.get('csrf')
    // The cookie is SameSite=Lax, so a form posted from another site arrives without it.
    if (!consent || !csrf || csrf !== consent.csrf || cookies(request).get(CSRF_COOKIE) !== csrf) {
      return errorPage(
        'This consent request expired or did not come from this page. Start again from your MCP client.',
        403,
      )
    }
    const clearCsrf = setCookie(CSRF_COOKIE, '', 0)

    if (form!.get('action') !== 'approve') {
      return redirect(
        clientRedirect(consent.request, {
          error: 'access_denied',
          error_description: 'The user declined.',
        }),
        [clearCsrf],
        303,
      )
    }

    const signedIn = await source.current(event)
    if (signedIn) {
      if (consent.account !== undefined && consent.account !== signedIn.account.sub) {
        return errorPage(
          'You signed in as someone else while this page was open. Start again from your MCP client.',
          403,
        )
      }
      return complete(signedIn, consent.request, event, [clearCsrf])
    }

    // Approved before signing in: the approval waits in this browser for this exact request.
    const approval = await seal(
      'approved',
      {
        client_id: consent.request.client_id,
        redirect_uri: consent.request.redirect_uri,
        code_challenge: consent.request.code_challenge,
        scope: consent.request.scope,
      },
      FLOW_TTL,
    )
    const response = await source.login(event, `${base}/oauth/authorize${consent.query}`)
    response.headers.append('set-cookie', clearCsrf)
    response.headers.append('set-cookie', setCookie(APPROVED_COOKIE, approval, FLOW_TTL))
    return response
  }

  async function issue(grant: Grant): Promise<Response> {
    const remaining = grant.upstream?.accessExpiresAt
      ? grant.upstream.accessExpiresAt - now()
      : ACCESS_TTL
    const ttl = Math.max(1, Math.min(ACCESS_TTL, remaining))
    const access: JWTPayload = {
      sub: grant.account.sub,
      client_id: grant.client_id,
      account: grant.account,
      ...(grant.upstream ? { upstream: grant.upstream.accessToken } : {}),
      ...(grant.scope.length ? { scope: grant.scope.join(' ') } : {}),
    }
    return json({
      access_token: await seal('access', access, ttl, resource),
      token_type: 'Bearer',
      expires_in: ttl,
      refresh_token: await seal('refresh', { grant }, Math.max(1, grant.expires_at - now())),
      ...(grant.scope.length ? { scope: grant.scope.join(' ') } : {}),
    })
  }

  async function token(event: H3Event): Promise<Response> {
    const form = await formBody(event.req)
    if (!form) return oauthError('invalid_request', 'Send a form-encoded body.')
    const clientId = form.get('client_id')
    if (!clientId) return oauthError('invalid_client', '`client_id` is required.', 401)
    const resourceParam = form.get('resource')
    if (resourceParam !== null && normalizeResourceParam(resourceParam) !== resource)
      return oauthError('invalid_target', `This server only issues tokens for ${resource}.`)

    const grantType = form.get('grant_type')

    if (grantType === 'authorization_code') {
      const code = await open<CodePayload>('code', form.get('code'))
      const verifier = form.get('code_verifier')
      if (
        !code ||
        code.grant.client_id !== clientId ||
        code.redirect_uri !== form.get('redirect_uri') ||
        !verifier ||
        !VERIFIER.test(verifier) ||
        (await s256(verifier)) !== code.code_challenge
      ) {
        return oauthError('invalid_grant', 'The authorization code is invalid or expired.')
      }
      return issue(code.grant)
    }

    if (grantType === 'refresh_token') {
      const refresh = await open<RefreshPayload>('refresh', form.get('refresh_token'))
      if (!refresh || refresh.grant.client_id !== clientId) {
        return oauthError('invalid_grant', 'The refresh token is invalid or expired.')
      }
      const { grant } = refresh
      const next = source.refresh ? await source.refresh(grant) : grant
      if (!next) return oauthError('invalid_grant', 'This sign-in is no longer valid.')
      return issue({
        ...grant,
        account: next.account,
        ...(next.upstream ? { upstream: next.upstream } : {}),
        expires_at: next.upstream?.refreshExpiresAt ?? grant.expires_at,
      })
    }

    return oauthError('unsupported_grant_type', 'Use `authorization_code` or `refresh_token`.')
  }

  async function register(event: H3Event): Promise<Response> {
    if (!event.req.headers.get('content-type')?.startsWith('application/json'))
      return oauthError('invalid_client_metadata', 'Send client metadata as JSON.')
    let body: unknown
    try {
      const text = await readLimited(event.req, MAX_BODY)
      if (text === undefined) return oauthError('invalid_client_metadata', 'The body is too large.')
      body = JSON.parse(text)
    } catch {
      return oauthError('invalid_client_metadata', 'The body is not valid JSON.')
    }
    if (!isRecord(body)) return oauthError('invalid_client_metadata', 'Send a JSON object.')

    const redirectUris = stringList(body.redirect_uris)
    if (!redirectUris?.length || redirectUris.length > 10)
      return oauthError('invalid_redirect_uri', 'List between one and ten `redirect_uris`.')
    if (!redirectUris.every(acceptableRedirect))
      return oauthError(
        'invalid_redirect_uri',
        'A redirect URI uses a refused scheme, a fragment or credentials.',
      )
    if (!redirectUris.some(usableRedirect))
      return oauthError(
        'invalid_redirect_uri',
        'Register at least one HTTPS or loopback redirect URI.',
      )

    const clientName =
      typeof body.client_name === 'string' && body.client_name.trim()
        ? body.client_name.trim().slice(0, 100)
        : undefined
    const clientId = await seal('client', {
      redirect_uris: redirectUris,
      ...(clientName ? { client_name: clientName } : {}),
    })

    return json(
      {
        client_id: clientId,
        client_id_issued_at: now(),
        redirect_uris: redirectUris,
        ...(clientName ? { client_name: clientName } : {}),
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      201,
    )
  }

  async function revoke(event: H3Event): Promise<Response> {
    const form = await formBody(event.req)
    if (!form) return oauthError('invalid_request', 'Send a form-encoded body.')
    const value = form.get('token')
    const refresh = await open<RefreshPayload>('refresh', value)
    const access = refresh ? undefined : await open<AccessPayload>('access', value, resource)
    const upstream = refresh?.grant.upstream?.accessToken ?? access?.upstream
    if (upstream && source.revoke) await source.revoke(upstream)
    return new Response(null, { status: 200, headers: { ...CORS, 'cache-control': 'no-store' } })
  }

  const routes: Record<string, Partial<Record<string, (event: H3Event) => Promise<Response>>>> = {
    [`${base}/oauth/register`]: { POST: register },
    [`${base}/oauth/authorize`]: { GET: authorize, POST: decide },
    [`${base}/oauth/token`]: { POST: token },
    [`${base}/oauth/revoke`]: { POST: revoke },
    ...Object.fromEntries(
      Object.entries(source.callbacks ?? {}).map(([path, handle]) => [
        `${base}${path}`,
        { GET: handle },
      ]),
    ),
  }

  const metadata = {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    ...(supported.length ? { scopes_supported: supported } : {}),
  }

  async function serve(event: H3Event): Promise<Response> {
    const request = event.req
    const route = routes[new URL(request.url).pathname]
    if (!route) return new Response(null, { status: 404 })
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    const handle = route[request.method]
    if (!handle) {
      return new Response(null, { status: 405, headers: { allow: Object.keys(route).join(', ') } })
    }
    return handle(event)
  }

  return {
    async verify(value, event) {
      const access = await open<AccessPayload>('access', value, resource)
      if (!access) return false
      event.context.oauth = {
        ...access.account,
        iss: issuer,
        aud: resource,
        client_id: access.client_id,
        ...(access.exp === undefined ? {} : { exp: access.exp }),
        ...(access.scope ? { scope: access.scope } : {}),
      }
      if (access.upstream) upstreamByEvent.set(event, access.upstream)
      return true
    },
    async authorizationServerHandler(event) {
      if (event.req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
      return json(metadata)
    },
    // Nitro 2 routes receive an H3 v1 event; the session lookup gets the same request as H3 v2.
    routesHandler: (event: H3Event | McpNodeEvent) =>
      isNodeEvent(event)
        ? serveNodeEvent(event, (request, eventContext) => serve(new Event(request, eventContext)))
        : serve(event),
  }
}

function normalizeResourceParam(value: string): string | undefined {
  try {
    return normalizeResource(value)
  } catch {
    return undefined
  }
}
