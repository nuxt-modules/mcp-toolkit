import {
  EncryptJWT,
  base64url,
  createLocalJWKSet,
  createRemoteJWKSet,
  customFetch,
  decodeJwt,
  errors,
  jwtDecrypt,
  jwtVerify,
} from 'jose'
import { configError } from '../errors.ts'
import { H3Event as Event } from 'h3'
import { isNodeEvent, serveNodeEvent } from '../node-event.ts'
import { oauthServer } from '../oauth.ts'
import { setCaller } from '../caller.ts'
import { normalizeResource } from '../oauth-url.ts'
import { envValue } from './env.ts'
import type { H3Event } from 'h3/generic'
import type { JWK, JWTPayload, JWTVerifyGetKey } from 'jose'
import type { McpNodeEvent } from '../node-event.ts'
import type {
  McpOAuthClaims,
  McpOAuthServerFactory,
  McpOAuthServerParts,
  McpOAuthServiceToken,
  McpOAuthApiKeys,
} from '../oauth.ts'

/** Who is signed in: `sub` plus any claims `authorize` and tools read from `event.context.oauth`. */
export type McpAccount = McpOAuthClaims & { sub: string }

export interface AccountsOptions {
  /** This MCP endpoint, which is also the token issuer. Defaults to the route of the `mcp()` serving it. */
  resource?: string
  /**
   * Key material for everything this server issues, at least 32 characters,
   * or a function that returns it on first use. Defaults to `NITRO_MCP_OAUTH_SECRET`;
   * the Nuxt module derives it from `appSecret`. Changing it signs every client out.
   */
  secret?: string | (() => string | Promise<string>)
  /** Replaces the granted and advertised scopes, which default to those the definitions declare. */
  scopes?: string[]
  /** Granted and advertised beside the scopes the definitions declare. */
  extraScopes?: string[]
  /** Static bearer tokens for callers that cannot sign in, such as a scheduled job. */
  serviceTokens?: McpOAuthServiceToken[]
  /** API keys accepted beside the tokens this server issues. */
  apiKeys?: McpOAuthApiKeys
  /**
   * The app's sign-in page, for someone who is not signed in. A path gets
   * `?redirect=<path to resume>` appended; a function builds the URL from that path.
   *
   * @example '/login'
   */
  login: string | ((returnTo: string) => string)
  /** The user signed in to the app on this request, read from its own session, or nothing. */
  user: (event: H3Event) => McpAccount | null | undefined | Promise<McpAccount | null | undefined>
  /**
   * The identity an app client acts as, or nothing to refuse it. Turns on the
   * `client_credentials` grant, which Vercel Connect uses for app tokens. Only
   * clients whose metadata document declares `private_key_jwt` and the
   * `client_credentials` grant reach it, after their signature is checked.
   * `authorize` then applies to the identity as to a user's. No refresh token
   * is issued; the client asks again.
   *
   * @example
   * app: ({ clientId }) => clientId === TRUSTED ? { sub: 'app:connect' } : null
   */
  app?: (
    client: { clientId: string; clientName: string },
    event: H3Event,
  ) => McpAccount | null | undefined | Promise<McpAccount | null | undefined>
  /**
   * The app's own consent page, as a path on this site. It receives
   * `?request=<id>`, reads the request from `<route>/oauth/consent?request=<id>`
   * as an `McpConsentRequest`, and posts its `form` back. Without it, the
   * endpoint serves a plain built-in page.
   *
   * @example '/oauth/consent'
   */
  consent?: string
  /**
   * Fetches client metadata documents and their `jwks_uri`. The toolkit refuses
   * private address literals but does not resolve hostnames: pass a `fetch` that
   * resolves and pins public addresses, such as one built on an undici dispatcher,
   * where the runtime allows it.
   */
  fetch?: typeof globalThis.fetch
}

/** What the user is asked to approve, for an app's own consent page. */
export interface McpConsentRequest {
  /** The name the client gave. Unverified unless `clientHost` is set. */
  clientName: string
  /** Host of the client's metadata document, which vouches for its name. Absent when the client registered itself. */
  clientHost?: string
  /** Host the browser returns to after the decision. */
  redirectHost: string
  /** The client only receives sign-ins on this computer, so any local program can claim its name. */
  localOnly: boolean
  /** The MCP endpoint the client asks to use. */
  resource: string
  /** The scopes the client receives on approval. */
  scopes: string[]
  /** Who is signed in. Absent when the user signs in after approving. */
  account?: { sub: string; name: string }
  /**
   * Post these as an `application/x-www-form-urlencoded` form from the page
   * itself, with `action=approve` or `action=deny`, so the browser follows the
   * redirect to the client.
   */
  form: { action: string; request: string; csrf: string }
}

/** OAuth options for an endpoint that issues its own tokens. Pass them to `defineMcpServer({ oauth })`. */
export type McpOAuthServer = Pick<
  AccountsOptions,
  'resource' | 'scopes' | 'extraScopes' | 'serviceTokens' | 'apiKeys'
> & {
  readonly [oauthServer]: McpOAuthServerFactory
}

type Purpose = 'client' | 'consent' | 'consented' | 'approved' | 'code' | 'access' | 'refresh'

interface Client {
  clientId: string
  clientName: string
  redirectUris: string[]
  /** CIMD clients are identified by an HTTPS URL; DCR clients registered themselves. */
  metadataDocument: boolean
  /** Keys a `private_key_jwt` client signs its token requests with; absent for public clients. */
  keys?: JWTVerifyGetKey
  /** A signing client that declared the `client_credentials` grant, so it may ask for app tokens. */
  appClient?: true
}

interface AuthorizationRequest {
  client_id: string
  client_name: string
  redirect_uri: string
  code_challenge: string
  state?: string
  scope: string[]
}

interface Grant {
  account: McpAccount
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
  details: Omit<McpConsentRequest, 'form'>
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
  client_id: string
  scope?: string
  /** Issued through `client_credentials`: the token acts as an app, not a person. */
  app?: true
}

const ACCESS_TTL = 600
const CODE_TTL = 60
const FLOW_TTL = 600
const CONSENT_TTL = 60 * 60 * 24 * 365
// A grant unused for this long ends, and the user signs in again.
const GRANT_TTL = 60 * 60 * 24 * 30
const MAX_CONSENTED_CLIENTS = 20
const MAX_BODY = 8192
const CIMD_MAX_BYTES = 5120
const CIMD_TIMEOUT = 10_000
const CIMD_CACHE_TTL = 300_000
const CIMD_CACHE_SIZE = 100
const JWT_BEARER = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
const ASSERTION_ALGORITHMS = ['RS256', 'PS256', 'ES256', 'EdDSA']
// Nothing records a used `jti`, so an assertion must expire soon after it is made.
const ASSERTION_MAX_TTL = 300

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const DANGEROUS_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'file:', 'blob:'])
const VERIFIER = /^[\w.~-]{43,128}$/
const CONSENT_COOKIE = '__Host-mcp-oauth-consent'
const CSRF_COOKIE = '__Host-mcp-oauth-csrf'
const APPROVED_COOKIE = '__Host-mcp-oauth-approved'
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

function secretTooShort() {
  return configError(
    'mcp.INVALID_ACCOUNTS_CONFIG',
    '`accounts.secret` must be at least 32 characters.',
  )
}

// One key per purpose, so a value sealed for one use never opens as another.
// A secret given as a function is read on first use; a failed read is retried.
function keyring(
  secret: string | (() => string | Promise<string>),
): (purpose: Purpose) => Promise<Uint8Array> {
  let base: Promise<CryptoKey> | undefined
  const root = () =>
    (base ??= (async () => {
      const value = typeof secret === 'function' ? await secret() : secret
      if (value.length < 32) throw secretTooShort()
      return crypto.subtle.importKey('raw', encoder.encode(value), 'HKDF', false, ['deriveBits'])
    })().catch((error: unknown) => {
      base = undefined
      throw error
    }))
  const keys: Partial<Record<Purpose, Promise<Uint8Array>>> = {}
  return (purpose) =>
    (keys[purpose] ??= root().then(
      async (key) =>
        new Uint8Array(
          await crypto.subtle.deriveBits(
            {
              name: 'HKDF',
              hash: 'SHA-256',
              salt: encoder.encode('nitro-mcp-toolkit/oauth-accounts'),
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

function createSealer(secret: NonNullable<AccountsOptions['secret']>, issuer: string): Sealer {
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
  const url = publicHttpsUrl(clientId)
  if (!url || url.pathname === '/' || /(?:^|\/)\.{1,2}(?:\/|$)/.test(url.pathname)) return undefined
  return url
}

// The client an assertion names, read before its signature is checked against that client's keys.
function assertedClient(assertion: string): string | undefined {
  try {
    const { iss } = decodeJwt(assertion)
    return typeof iss === 'string' ? iss : undefined
  } catch {
    return undefined
  }
}

// HTTPS on a host that isn't visibly private, for documents and key sets the server fetches.
function publicHttpsUrl(value: string): URL | undefined {
  const url = parseUrl(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash)
    return undefined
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

/**
 * Sign MCP clients in with the app's own accounts. The endpoint becomes an
 * OAuth 2.1 authorization server: a client opens `/oauth/authorize`, the user
 * approves it on a consent page and signs in on `login` if needed, and the
 * client receives tokens bound to this endpoint. Nothing is stored: what it
 * issues is sealed under `secret`.
 */
export function accounts(options: AccountsOptions): McpOAuthServer {
  const secret = options.secret ?? envValue(['NITRO_MCP_OAUTH_SECRET'])
  if (!secret) {
    throw configError(
      'mcp.INVALID_ACCOUNTS_CONFIG',
      '`accounts` needs a `secret`, or `NITRO_MCP_OAUTH_SECRET`.',
    )
  }
  if (typeof secret === 'string' && secret.length < 32) throw secretTooShort()
  if (options.consent !== undefined && !/^\/(?!\/)/.test(options.consent)) {
    throw configError(
      'mcp.INVALID_ACCOUNTS_CONFIG',
      '`accounts.consent` must be a path on this site, such as `/oauth/consent`.',
    )
  }
  const { resource, scopes, extraScopes, serviceTokens, apiKeys } = options
  return {
    ...(resource ? { resource } : {}),
    ...(scopes ? { scopes } : {}),
    ...(extraScopes ? { extraScopes } : {}),
    ...(serviceTokens ? { serviceTokens } : {}),
    ...(apiKeys ? { apiKeys } : {}),
    [oauthServer]: (context) => endpointServer(secret, options, context),
  }
}

function displayName(account: McpAccount): string {
  for (const key of ['name', 'login', 'email']) {
    const value = account[key]
    if (typeof value === 'string' && value) return value
  }
  return account.sub
}

// Each endpoint is its own issuer, with its routes under its own path, so two
// endpoints on one site never accept each other's codes, clients or tokens.
function endpointServer(
  secret: NonNullable<AccountsOptions['secret']>,
  options: AccountsOptions,
  context: Parameters<McpOAuthServerFactory>[0],
): McpOAuthServerParts {
  const { resource } = context
  const issuer = resource
  const base = new URL(resource).pathname.replace(/\/+$/, '')
  const supported = [...context.scopes]
  const { seal, open } = createSealer(secret, issuer)
  const metadataDocuments = new Map<string, { client: Client; expires: number }>()
  const send = options.fetch ?? fetch
  const grantTypes = [
    'authorization_code',
    'refresh_token',
    ...(options.app ? ['client_credentials'] : []),
  ]

  async function fetchMetadataDocument(url: URL): Promise<Client | undefined> {
    const cached = metadataDocuments.get(url.href)
    if (cached && cached.expires > Date.now()) return cached.client

    const response = await send(url, {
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

    const method = document.token_endpoint_auth_method ?? 'none'
    let verifyKeys: JWTVerifyGetKey | undefined
    if (method === 'private_key_jwt') {
      const jwksUri =
        typeof document.jwks_uri === 'string' ? publicHttpsUrl(document.jwks_uri) : undefined
      if (jwksUri) {
        verifyKeys = createRemoteJWKSet(jwksUri, {
          timeoutDuration: CIMD_TIMEOUT,
          [customFetch]: send,
        })
      } else if (Array.isArray(keys) && keys.length) {
        verifyKeys = createLocalJWKSet({
          keys: keys.filter((key): key is JWK => isRecord(key) && typeof key.kty === 'string'),
        })
      } else {
        return undefined
      }
    } else if (method !== 'none') {
      return undefined
    }

    const client: Client = {
      clientId: url.href,
      clientName: document.client_name,
      redirectUris,
      metadataDocument: true,
      ...(verifyKeys ? { keys: verifyKeys } : {}),
      ...(verifyKeys && stringList(document.grant_types)?.includes('client_credentials')
        ? { appClient: true as const }
        : {}),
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

  async function currentAccount(event: H3Event): Promise<McpAccount | undefined> {
    const account = await options.user(event)
    if (!account) return undefined
    if (typeof account.sub !== 'string' || account.sub === '') {
      throw configError(
        'mcp.INVALID_ACCOUNTS_CONFIG',
        '`accounts.user` must return an account with a non-empty `sub`.',
      )
    }
    return account
  }

  function signIn(returnTo: string): Response {
    const { login } = options
    const location =
      typeof login === 'function'
        ? login(returnTo)
        : `${login}${login.includes('?') ? '&' : '?'}redirect=${encodeURIComponent(returnTo)}`
    return redirect(location, [], 303)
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
    account: McpAccount,
    authorization: AuthorizationRequest,
    event: H3Event,
    extraCookies: string[] = [],
  ): Promise<Response> {
    const request = event.req
    const scope = await allowedScopes(account, authorization.scope, event)
    if (!scope) {
      return redirect(
        clientRedirect(authorization, { error: 'access_denied', error_description: NOT_ALLOWED }),
        extraCookies,
      )
    }
    const grant: Grant = {
      account,
      client_id: authorization.client_id,
      scope,
      expires_at: now() + GRANT_TTL,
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
    const pair = `${account.sub} ${authorization.client_id}`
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
    ])
  }

  function consentDetails(
    client: Client,
    request: AuthorizationRequest,
    account: McpAccount | undefined,
  ): Omit<McpConsentRequest, 'form'> {
    return {
      clientName: client.clientName,
      ...(client.metadataDocument ? { clientHost: new URL(client.clientId).host } : {}),
      redirectHost: new URL(request.redirect_uri).host,
      localOnly: client.redirectUris.every((uri) => {
        const url = parseUrl(uri)
        return !url || url.protocol !== 'https:' || LOOPBACK_HOSTS.has(url.hostname)
      }),
      resource,
      scopes: request.scope,
      ...(account ? { account: { sub: account.sub, name: displayName(account) } } : {}),
    }
  }

  function consentForm(sealed: string, csrf: string): McpConsentRequest['form'] {
    return { action: `${base}/oauth/authorize`, request: sealed, csrf }
  }

  function consentPage(details: Omit<McpConsentRequest, 'form'>, sealed: string, csrf: string) {
    const name = escapeHtml(details.clientName)
    const rows = [
      `<dt>Client</dt><dd>${details.clientHost ? escapeHtml(details.clientHost) : 'Registered itself; its name is not verified'}</dd>`,
      `<dt>Sends you back to</dt><dd>${escapeHtml(details.redirectHost)}</dd>`,
      `<dt>Server</dt><dd>${escapeHtml(details.resource)}</dd>`,
      details.scopes.length
        ? `<dt>Access</dt><dd>${escapeHtml(details.scopes.join(', '))}</dd>`
        : '',
      details.account ? `<dt>Signed in as</dt><dd>${escapeHtml(details.account.name)}</dd>` : '',
    ].join('')
    const warning = details.localOnly
      ? '<p class="warn">This client only receives sign-ins on this computer. Any program running locally can claim its name, so approve only if you started this sign-in yourself.</p>'
      : ''
    const next = details.account ? '' : ' You will sign in next.'
    const form = consentForm(sealed, csrf)
    return page(
      `Connect ${details.clientName}`,
      `<h1>Connect ${name}?</h1><p>${name} wants to use this MCP server as you.${next}</p><dl>${rows}</dl>${warning}<form method="post" action="${escapeHtml(form.action)}"><input type="hidden" name="request" value="${escapeHtml(form.request)}"><input type="hidden" name="csrf" value="${escapeHtml(form.csrf)}"><button name="action" value="approve">Approve</button><button name="action" value="deny">Cancel</button></form>`,
      200,
      { 'set-cookie': setCookie(CSRF_COOKIE, csrf, FLOW_TTL) },
    )
  }

  // Read by the app's own consent page. The request is sealed, so its details can't be forged.
  async function consentRequest(event: H3Event): Promise<Response> {
    const sealed = new URL(event.req.url).searchParams.get('request')
    const consent = await open<ConsentPayload>('consent', sealed)
    if (!consent || !sealed) {
      return Response.json(
        {
          error: 'invalid_request',
          error_description: 'This consent request expired. Start again from your MCP client.',
        },
        { status: 400, headers: { 'cache-control': 'no-store' } },
      )
    }
    const body: McpConsentRequest = { ...consent.details, form: consentForm(sealed, consent.csrf) }
    return Response.json(body, { headers: { 'cache-control': 'no-store' } })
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
    const account = await currentAccount(event)
    const scope = account
      ? await allowedScopes(account, grantedScopes(params.get('scope')), event)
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

    if (account) {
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
      const pair = `${account.sub} ${client.clientId}`
      const remembered = (await consented(event.req)).find((entry) => entry.pair === pair)
      if (approvedNow || (remembered && covers(remembered.scope))) {
        return complete(account, authorization, event)
      }
    }

    const csrf = randomToken()
    const details = consentDetails(client, authorization, account)
    const sealed = await seal(
      'consent',
      {
        request: authorization,
        details,
        csrf,
        query: url.search,
        ...(account ? { account: account.sub } : {}),
      },
      FLOW_TTL,
    )
    if (!options.consent) return consentPage(details, sealed, csrf)
    const { consent } = options
    return redirect(
      `${consent}${consent.includes('?') ? '&' : '?'}request=${encodeURIComponent(sealed)}`,
      [setCookie(CSRF_COOKIE, csrf, FLOW_TTL)],
    )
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

    const account = await currentAccount(event)
    if (account) {
      if (consent.account !== undefined && consent.account !== account.sub) {
        return errorPage(
          'You signed in as someone else while this page was open. Start again from your MCP client.',
          403,
        )
      }
      return complete(account, consent.request, event, [clearCsrf])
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
    const response = signIn(`${base}/oauth/authorize${consent.query}`)
    response.headers.append('set-cookie', clearCsrf)
    response.headers.append('set-cookie', setCookie(APPROVED_COOKIE, approval, FLOW_TTL))
    return response
  }

  // An app token (client_credentials) comes without a refresh token (RFC 6749 §4.4.3).
  async function issue(grant: Grant, app = false): Promise<Response> {
    const ttl = ACCESS_TTL
    const access: JWTPayload = {
      sub: grant.account.sub,
      client_id: grant.client_id,
      account: grant.account,
      ...(grant.scope.length ? { scope: grant.scope.join(' ') } : {}),
      ...(app ? { app: true } : {}),
    }
    return json({
      access_token: await seal('access', access, ttl, resource),
      token_type: 'Bearer',
      expires_in: ttl,
      ...(!app
        ? {
            refresh_token: await seal('refresh', { grant }, Math.max(1, grant.expires_at - now())),
          }
        : {}),
      ...(grant.scope.length ? { scope: grant.scope.join(' ') } : {}),
    })
  }

  async function validAssertion(assertion: string, client: Client): Promise<boolean> {
    try {
      const { payload } = await jwtVerify(assertion, client.keys!, {
        issuer: client.clientId,
        subject: client.clientId,
        audience: [issuer, `${issuer}/oauth/token`],
        algorithms: ASSERTION_ALGORITHMS,
        requiredClaims: ['exp', 'jti'],
        clockTolerance: 5,
      })
      return payload.exp! <= now() + ASSERTION_MAX_TTL
    } catch (error) {
      if (error instanceof errors.JOSEError) return false
      throw error
    }
  }

  async function token(event: H3Event): Promise<Response> {
    const form = await formBody(event.req)
    if (!form) return oauthError('invalid_request', 'Send a form-encoded body.')
    const assertion =
      form.get('client_assertion_type') === JWT_BEARER ? form.get('client_assertion') : null
    const clientId = form.get('client_id') ?? (assertion ? assertedClient(assertion) : undefined)
    if (!clientId) return oauthError('invalid_client', '`client_id` is required.', 401)
    // A client that publishes keys proves every token request with them (RFC 7523 §2.2).
    // Unreadable metadata fails closed: it may be what declares the keys.
    const metadata = metadataDocumentUrl(clientId)
    const client = metadata ? await resolveClient(clientId) : undefined
    if (metadata && !client) {
      return oauthError('invalid_client', 'The client metadata document could not be read.', 401)
    }
    if (client?.keys && !(assertion && (await validAssertion(assertion, client)))) {
      return oauthError('invalid_client', 'A signed `client_assertion` is required.', 401)
    }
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
      // Each refresh extends the grant, so a client in use stays connected; `authorize` still runs on every call.
      return issue({ ...refresh.grant, expires_at: now() + GRANT_TTL })
    }

    if (grantType === 'client_credentials' && options.app) {
      // Only a signing client gets here with `keys`, and its assertion was checked above.
      if (!client?.appClient)
        return oauthError(
          'unauthorized_client',
          'Only a client whose metadata document declares `private_key_jwt` and `client_credentials` may ask for an app token.',
        )
      const account = await options.app(
        { clientId: client.clientId, clientName: client.clientName },
        event,
      )
      if (account && (typeof account.sub !== 'string' || account.sub === '')) {
        throw configError(
          'mcp.INVALID_ACCOUNTS_CONFIG',
          '`accounts.app` must return an account with a non-empty `sub`.',
        )
      }
      const scope =
        account && (await allowedScopes(account, grantedScopes(form.get('scope')), event))
      if (!account || !scope) return oauthError('unauthorized_client', NOT_ALLOWED)
      return issue(
        { account, client_id: client.clientId, scope, expires_at: now() + ACCESS_TTL },
        true,
      )
    }

    return oauthError(
      'unsupported_grant_type',
      `Use ${grantTypes.map((grant) => `\`${grant}\``).join(', ')}.`,
    )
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

  const routes: Record<string, Partial<Record<string, (event: H3Event) => Promise<Response>>>> = {
    [`${base}/oauth/register`]: { POST: register },
    [`${base}/oauth/authorize`]: { GET: authorize, POST: decide },
    [`${base}/oauth/token`]: { POST: token },
    ...(options.consent ? { [`${base}/oauth/consent`]: { GET: consentRequest } } : {}),
  }

  const metadata = {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: grantTypes,
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    token_endpoint_auth_signing_alg_values_supported: ASSERTION_ALGORITHMS,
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
      // The grant alone decides the scopes; any the session carried were never consented to.
      const { scope: _scope, scp: _scp, ...account } = access.account
      event.context.oauth = {
        ...account,
        iss: issuer,
        aud: resource,
        client_id: access.client_id,
        ...(access.exp === undefined ? {} : { exp: access.exp }),
        ...(access.scope ? { scope: access.scope } : {}),
      }
      // `user` returns the app's own account, so its `sub` is the app's user ID.
      setCaller(event, { id: access.account.sub, type: access.app ? 'service' : 'user' })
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
