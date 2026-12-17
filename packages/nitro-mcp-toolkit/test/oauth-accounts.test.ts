import { H3Event } from 'h3'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMcpHandler, defineMcpObserver, defineMcpTool } from '../src/runtime/index.ts'
import { accounts } from '../src/runtime/oauth/accounts.ts'
import type { McpCaller, McpHandlerOptions } from '../src/runtime/index.ts'
import { mcpRequest } from './helpers/request.ts'
import type {
  AccountsOptions,
  McpConsentRequest,
  McpOAuthServer,
} from '../src/runtime/oauth/accounts.ts'

const RESOURCE = 'https://example.com/mcp'
const REDIRECT = 'https://client.example/callback'
const CIMD = 'https://client.example/oauth/client.json'
const encoder = new TextEncoder()

type Server = ReturnType<typeof serve>

// The caller each served tool call was attributed to, most recent last.
const callers: (McpCaller | undefined)[] = []

function serve(
  oauth: McpOAuthServer,
  scopes = ['read'],
  authorize?: McpHandlerOptions['authorize'],
) {
  return createMcpHandler({
    oauth,
    ...(authorize ? { authorize } : {}),
    observers: [
      defineMcpObserver({ name: 'callers', operation: (op) => void callers.push(op.caller) }),
    ],
    tools: [
      defineMcpTool({
        name: 'whoami',
        scopes: [scopes[0]!],
        handler: (event) => `${event.context.oauth?.sub}`,
      }),
      ...scopes
        .slice(1)
        .map((scope) => defineMcpTool({ name: scope, scopes: [scope], handler: () => scope })),
    ],
  })
}

function routes(server: Server, init: { req: Request }) {
  return server.oauth.routesHandler!(new H3Event(init.req))
}

async function challengeOf(verifier: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier)))
  return btoa(String.fromCharCode(...digest))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

// Every field the token and registration endpoints return, as text.
async function fields(response: Response): Promise<Record<string, string>> {
  const value: unknown = await response.json()
  return Object.fromEntries(
    Object.entries(typeof value === 'object' && value ? value : {}).map(([k, v]) => [k, String(v)]),
  )
}

class Browser {
  jar = new Map<string, string>()
  async send(proxy: Server, request: Request): Promise<Response> {
    if (this.jar.size) {
      request.headers.set(
        'cookie',
        [...this.jar].map(([name, value]) => `${name}=${value}`).join('; '),
      )
    }
    const response = await routes(proxy, { req: request })
    for (const cookie of response.headers.getSetCookie()) {
      const [pair, ...attributes] = cookie.split('; ')
      const [name, value] = [
        pair!.slice(0, pair!.indexOf('=')),
        pair!.slice(pair!.indexOf('=') + 1),
      ]
      if (attributes.includes('Max-Age=0')) this.jar.delete(name)
      else this.jar.set(name, value)
    }
    return response
  }
}

const form = (body: Record<string, string>) =>
  ({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  }) satisfies RequestInit

async function register(proxy: Server, redirectUris = [REDIRECT]) {
  const response = await routes(proxy, {
    req: new Request('https://example.com/mcp/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Cursor', redirect_uris: redirectUris }),
    }),
  })
  return { response, body: await fields(response) }
}

function authorizeUrl(
  clientId: string,
  verifierChallenge: string,
  extra: Record<string, string> = {},
) {
  const url = new URL('https://example.com/mcp/oauth/authorize')
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: verifierChallenge,
    code_challenge_method: 'S256',
    state: 'client-state',
    resource: RESOURCE,
    ...extra,
  }).toString()
  return url.href
}

const VERIFIER = 'v'.repeat(43)

async function exchange(proxy: Server, body: Record<string, string>) {
  const response = await routes(proxy, {
    req: new Request('https://example.com/mcp/oauth/token', form(body)),
  })
  return { status: response.status, body: await fields(response) }
}

function mcpCall(token: string, version?: string, tool = 'whoami') {
  return mcpRequest(
    'tools/call',
    { name: tool, arguments: {} },
    { url: RESOURCE, version, headers: { authorization: `Bearer ${token}` } },
  )
}

describe('accounts()', () => {
  const SECRET = 's'.repeat(32)
  const app = (
    authorize?: McpHandlerOptions['authorize'],
    options: Partial<AccountsOptions> = {},
  ) =>
    serve(
      accounts({
        resource: RESOURCE,
        secret: SECRET,
        login: '/login',
        user: (event) => {
          const sub = event.req.headers.get('cookie')?.match(/app-session=(\w+)/)?.[1]
          return sub ? { sub, name: `User ${sub}` } : undefined
        },
        ...options,
      }),
      ['read', 'admin'],
      authorize,
    )

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  async function approve(server: Server, browser: Browser, page: Response) {
    const html = await page.text()
    const field = (name: string) => html.match(new RegExp(`name="${name}" value="([^"]+)"`))![1]!
    return browser.send(
      server,
      new Request(
        'https://example.com/mcp/oauth/authorize',
        form({ request: field('request'), csrf: field('csrf'), action: 'approve' }),
      ),
    )
  }

  async function start(server: Server, browser: Browser, verifier = VERIFIER, scope = 'read') {
    const { body } = await register(server)
    const url = authorizeUrl(body.client_id, await challengeOf(verifier), { scope })
    return { clientId: body.client_id, url, page: await browser.send(server, new Request(url)) }
  }

  // Signs `sub` in through the built-in consent page and returns the code redirect.
  async function signIn(server: Server, sub = 'alice', clientId?: string, scope = 'read') {
    const browser = new Browser()
    browser.jar.set('app-session', sub)
    const id = clientId ?? (await register(server)).body.client_id
    const page = await browser.send(
      server,
      new Request(authorizeUrl(id, await challengeOf(VERIFIER), { scope })),
    )
    const html = await page.clone().text()
    const location = new URL((await approve(server, browser, page)).headers.get('location')!)
    return { clientId: id, location, browser, html }
  }

  async function tokensFor(server: Server, sub = 'alice', scope = 'read') {
    const { clientId, location, html } = await signIn(server, sub, undefined, scope)
    const tokens = await exchange(server, {
      grant_type: 'authorization_code',
      code: location.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      client_id: clientId,
    })
    return { clientId, html, ...tokens }
  }

  it("publishes RFC 8414 metadata with the endpoint as issuer and its tools' scopes", async () => {
    const server = app()
    const response = await server.oauth.authorizationServerHandler({ req: { method: 'GET' } })
    expect(server.oauth.metadata.authorization_servers).toEqual([RESOURCE])
    const metadata = await response.json()
    expect(metadata).toMatchObject({
      issuer: RESOURCE,
      authorization_endpoint: 'https://example.com/mcp/oauth/authorize',
      token_endpoint: 'https://example.com/mcp/oauth/token',
      registration_endpoint: 'https://example.com/mcp/oauth/register',
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
      client_id_metadata_document_supported: true,
      scopes_supported: ['read', 'admin'],
    })
    // Nothing is stored, so there is nothing a revocation endpoint could revoke.
    expect(metadata).not.toHaveProperty('revocation_endpoint')
  })

  it("signs the app's own user in and serves scoped tools with their identity", async () => {
    const server = app()
    const browser = new Browser()
    browser.jar.set('app-session', 'alice')
    const { clientId, page } = await start(server, browser)
    expect(page.status).toBe(200)
    expect(await page.clone().text()).toContain('User alice')

    const back = await approve(server, browser, page)
    const location = new URL(back.headers.get('location')!)
    expect(location.origin + location.pathname).toBe(REDIRECT)
    const tokens = await exchange(server, {
      grant_type: 'authorization_code',
      code: location.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      client_id: clientId,
    })
    expect(tokens.body.scope).toBe('read')

    const handler = server
    const allowed = await handler.fetch(mcpCall(tokens.body.access_token))
    expect(await allowed.text()).toContain('alice')
    expect(callers.at(-1)).toEqual({ id: 'alice', type: 'user' })
    expect(
      await (await handler.fetch(mcpCall(tokens.body.access_token, undefined, 'admin'))).text(),
    ).toContain('-32003')
  })

  it('sends a signed-out user to login before showing the consent page', async () => {
    const server = app()
    const browser = new Browser()
    const { url, page: toLogin } = await start(server, browser)
    expect(toLogin.status).toBe(303)
    expect(browser.jar.has('__Host-mcp-oauth-csrf')).toBe(false)
    const login = new URL(toLogin.headers.get('location')!, 'https://example.com')
    expect(login.pathname).toBe('/login')
    const returnTo = login.searchParams.get('redirect')!
    expect(returnTo).toBe(`/mcp/oauth/authorize${new URL(url).search}`)

    browser.jar.set('app-session', 'alice')
    const consentPage = await browser.send(
      server,
      new Request(new URL(returnTo, 'https://example.com')),
    )
    expect(consentPage.status).toBe(200)
    const html = await consentPage.clone().text()
    expect(html).toContain('User alice')
    expect(html).not.toContain('You will sign in next.')

    const back = await approve(server, browser, consentPage)
    expect(new URL(back.headers.get('location')!).searchParams.get('code')).toBeTruthy()
  })

  it('refuses a disallowed account after sign-in before showing the consent page', async () => {
    const server = app(({ sub }) => sub === 'alice')
    const browser = new Browser()
    const { page: toLogin } = await start(server, browser)
    expect(toLogin.status).toBe(303)
    const login = new URL(toLogin.headers.get('location')!, 'https://example.com')

    browser.jar.set('app-session', 'mallory')
    const refused = await browser.send(
      server,
      new Request(new URL(login.searchParams.get('redirect')!, 'https://example.com')),
    )
    expect(refused.status).toBe(302)
    const location = new URL(refused.headers.get('location')!)
    expect(location.searchParams.get('error')).toBe('access_denied')
    expect(location.searchParams.get('code')).toBeNull()
  })

  it('reuses remembered consent after a signed-out user signs back in', async () => {
    const server = app()
    const browser = new Browser()
    browser.jar.set('app-session', 'alice')
    const { url, page } = await start(server, browser)
    await approve(server, browser, page)

    browser.jar.delete('app-session')
    const toLogin = await browser.send(server, new Request(url))
    expect(toLogin.status).toBe(303)
    const login = new URL(toLogin.headers.get('location')!, 'https://example.com')

    browser.jar.set('app-session', 'alice')
    const resumed = await browser.send(
      server,
      new Request(new URL(login.searchParams.get('redirect')!, 'https://example.com')),
    )
    expect(resumed.status).toBe(302)
    expect(new URL(resumed.headers.get('location')!).searchParams.get('code')).toBeTruthy()
  })

  it('sends the user back to login without approving when their session expires before consent is posted', async () => {
    const server = app()
    const browser = new Browser()
    browser.jar.set('app-session', 'alice')
    const { page } = await start(server, browser)
    browser.jar.delete('app-session')

    const toLogin = await approve(server, browser, page)
    expect(toLogin.status).toBe(303)
    const login = new URL(toLogin.headers.get('location')!, 'https://example.com')
    expect(login.pathname).toBe('/login')

    browser.jar.set('app-session', 'alice')
    const resumed = await browser.send(
      server,
      new Request(new URL(login.searchParams.get('redirect')!, 'https://example.com')),
    )
    expect(resumed.status).toBe(200)
    expect(await resumed.text()).toContain('Connect Cursor?')
  })

  it('remembers consent per account, not per browser', async () => {
    const server = app()
    const browser = new Browser()
    browser.jar.set('app-session', 'alice')
    const { url, page } = await start(server, browser)
    await approve(server, browser, page)
    expect((await browser.send(server, new Request(url))).status).toBe(302)

    browser.jar.set('app-session', 'bob')
    expect((await browser.send(server, new Request(url))).status).toBe(200)
  })

  it('asks again for scopes beyond those remembered', async () => {
    const server = app()
    const browser = new Browser()
    browser.jar.set('app-session', 'alice')
    const { clientId, url, page } = await start(server, browser)
    await approve(server, browser, page)
    const wider = authorizeUrl(clientId, await challengeOf(VERIFIER), { scope: 'read admin' })
    expect((await browser.send(server, new Request(wider))).status).toBe(200)
    expect((await browser.send(server, new Request(url))).status).toBe(302)
  })

  it("grants only the token's scopes when the session carries scope claims", async () => {
    const server = app(undefined, {
      user: (event) =>
        event.req.headers.get('cookie')?.includes('app-session=alice')
          ? { sub: 'alice', scope: 'admin', scp: ['admin'] }
          : undefined,
    })
    const { body } = await tokensFor(server)
    expect(body.scope).toBe('read')
    const refused = await server.fetch(mcpCall(body.access_token!, '2025-11-25', 'admin'))
    expect(await refused.text()).toContain('-32003')
  })

  it('refuses an approval when the signed-in account changed after the page was shown', async () => {
    const server = app()
    const browser = new Browser()
    browser.jar.set('app-session', 'alice')
    const { page } = await start(server, browser)
    browser.jar.set('app-session', 'mallory')
    const response = await approve(server, browser, page)
    expect(response.status).toBe(403)
    expect(response.headers.get('location')).toBeNull()
  })

  it('grants each account only the scopes authorize returns, at consent and on every call', async () => {
    const roles = new Map([
      ['alice', ['read', 'admin']],
      ['bob', ['read']],
    ])
    const server = app(({ sub }) => roles.get(sub) ?? false)

    const bob = await tokensFor(server, 'bob', 'read admin')
    expect(bob.html).toContain('<dt>Access</dt><dd>read</dd>')
    expect(bob.body.scope).toBe('read')

    const alice = await tokensFor(server, 'alice', 'read admin')
    expect(alice.body.scope).toBe('read admin')
    const call = (tool: string, token = alice.body.access_token) =>
      server.fetch(mcpCall(token, undefined, tool))
    expect(await (await call('admin')).text()).toContain('admin')

    // A scope the user may have but the token lacks: the client is asked to sign in for it.
    roles.set('bob', ['read', 'admin'])
    const stepUp = await call('admin', bob.body.access_token)
    expect(stepUp.status).toBe(403)
    expect(stepUp.headers.get('www-authenticate')).toContain('error="insufficient_scope"')

    // Demoted after sign-in: the token still carries `admin`, the next call does not get it,
    // and no challenge sends the client to sign in for a scope it cannot receive.
    roles.set('alice', ['read'])
    const refused = await call('admin')
    expect(refused.status).toBe(403)
    expect(await refused.clone().text()).toContain('-32003')
    expect(refused.headers.get('www-authenticate')).toBeNull()
    expect(await (await call('whoami')).text()).toContain('alice')

    roles.delete('alice')
    expect((await call('whoami')).status).toBe(403)
    const browser = new Browser()
    browser.jar.set('app-session', 'alice')
    const { page } = await start(server, browser, VERIFIER, 'read admin')
    const location = new URL(page.headers.get('location')!)
    expect(location.searchParams.get('error')).toBe('access_denied')
    expect(location.searchParams.get('code')).toBeNull()
  })

  it('warns when it grants declared scopes without authorize', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    app()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('without `authorize`'))
    warn.mockClear()
    app(() => true)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('returns the state and issuer, and serves the token on both protocol revisions', async () => {
    const server = app()
    const { location } = await signIn(server)
    expect(location.searchParams.get('state')).toBe('client-state')
    expect(location.searchParams.get('iss')).toBe(RESOURCE)
    const { body } = await tokensFor(server)
    for (const version of ['2026-07-28', '2025-11-25']) {
      const response = await server.fetch(mcpCall(body.access_token, version))
      expect(response.status).toBe(200)
      expect(await response.text()).toContain('alice')
    }
  })

  it('shows the client and redirect host on a page that cannot be framed', async () => {
    const server = app()
    const browser = new Browser()
    browser.jar.set('app-session', 'alice')
    const { page } = await start(server, browser)
    const html = await page.text()
    expect(html).toContain('Connect Cursor?')
    expect(html).toContain('client.example')
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(page.headers.get('x-frame-options')).toBe('DENY')
  })

  it('refuses an approval posted without the consent page cookie', async () => {
    const server = app()
    const browser = new Browser()
    browser.jar.set('app-session', 'alice')
    const { page } = await start(server, browser)
    browser.jar.delete('__Host-mcp-oauth-csrf')
    const response = await approve(server, browser, page)
    expect(response.status).toBe(403)
    expect(response.headers.get('location')).toBeNull()
  })

  it('never redirects to an unregistered or non-loopback http redirect URI', async () => {
    const server = app()
    const { body } = await register(server, [REDIRECT, 'http://127.0.0.1:3000/cb', 'cursor://cb'])
    const challenge = await challengeOf(VERIFIER)
    for (const redirect of [
      'https://evil.example/callback',
      'https://client.example/callback/other',
      'cursor://cb',
    ]) {
      const response = await routes(server, {
        req: new Request(authorizeUrl(body.client_id, challenge, { redirect_uri: redirect })),
      })
      expect(response.status).toBe(400)
      expect(response.headers.get('location')).toBeNull()
    }
    const loopback = await routes(server, {
      req: new Request(
        authorizeUrl(body.client_id, challenge, { redirect_uri: 'http://127.0.0.1:51234/cb' }),
        { headers: { cookie: 'app-session=alice' } },
      ),
    })
    expect(loopback.status).toBe(200)

    expect((await register(server, ['http://evil.example/cb'])).response.status).toBe(400)
    expect((await register(server, ['javascript:alert(1)', REDIRECT])).response.status).toBe(400)
  })

  it('refuses a code with the wrong verifier, client, redirect or resource', async () => {
    const server = app()
    const { clientId, location } = await signIn(server)
    const base = {
      grant_type: 'authorization_code',
      code: location.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      client_id: clientId,
    }
    const other = (await register(server)).body.client_id
    for (const body of [
      { ...base, code_verifier: 'w'.repeat(43) },
      { ...base, code_verifier: VERIFIER, client_id: other },
      { ...base, code_verifier: VERIFIER, redirect_uri: 'https://client.example/other' },
      { ...base, code_verifier: VERIFIER, resource: 'https://example.com/admin/mcp' },
    ]) {
      expect((await exchange(server, body)).body.error).toMatch(/invalid_grant|invalid_target/)
    }
  })

  it('issues a new refresh token and refuses an access token in its place', async () => {
    const server = app()
    const first = await tokensFor(server)
    const refresh = { grant_type: 'refresh_token', client_id: first.clientId }
    const second = await exchange(server, { ...refresh, refresh_token: first.body.refresh_token })
    expect(second.status).toBe(200)
    expect(second.body.refresh_token).not.toBe(first.body.refresh_token)
    expect(await (await server.fetch(mcpCall(second.body.access_token))).text()).toContain('alice')
    const misused = await exchange(server, { ...refresh, refresh_token: first.body.access_token })
    expect(misused).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
  })

  it('binds tokens to their resource and to their purpose', async () => {
    const server = app()
    const admin = app(undefined, { resource: 'https://example.com/admin/mcp' })
    const { clientId, body } = await tokensFor(server)
    const status = async (target: Server, token: string) =>
      (await target.fetch(mcpCall(token))).status
    expect(await status(server, body.access_token)).toBe(200)
    expect(await status(admin, body.access_token)).toBe(401)
    expect(await status(server, body.refresh_token)).toBe(401)
    expect(await status(server, clientId)).toBe(401)
    // A client registered on one endpoint is unknown to the other.
    const other = await routes(admin, {
      req: new Request(
        authorizeUrl(clientId, await challengeOf(VERIFIER)).replace(
          '/mcp/oauth',
          '/admin/mcp/oauth',
        ),
      ),
    })
    expect(other.status).toBe(400)
  })

  it('accepts a client metadata document whose client_id matches its URL', async () => {
    const fetched: string[] = []
    let document: unknown = {
      client_id: CIMD,
      client_name: 'Docs Client',
      redirect_uris: ['http://127.0.0.1:3000/callback'],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        fetched.push(String(input instanceof Request ? input.url : input))
        return Response.json(document)
      }),
    )
    const challenge = await challengeOf(VERIFIER)
    const response = await routes(app(), {
      req: new Request(
        authorizeUrl(CIMD, challenge, { redirect_uri: 'http://127.0.0.1:61000/callback' }),
        { headers: { cookie: 'app-session=alice' } },
      ),
    })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('only receives sign-ins on this computer')

    document = {
      client_id: 'https://other.example/c.json',
      client_name: 'X',
      redirect_uris: [REDIRECT],
    }
    const mismatched = await routes(app(), {
      req: new Request(authorizeUrl(CIMD, challenge, { redirect_uri: REDIRECT })),
    })
    expect(mismatched.status).toBe(400)

    fetched.length = 0
    for (const clientId of [
      'https://10.0.0.1/client.json',
      'https://printer.local/client.json',
      'https://[::ffff:127.0.0.1]/client.json',
    ]) {
      const privateHost = await routes(app(), {
        req: new Request(authorizeUrl(clientId, challenge)),
      })
      expect(privateHost.status).toBe(400)
    }
    expect(fetched).toEqual([])
  })

  describe('with a private_key_jwt client', () => {
    const JWKS_URI = 'https://client.example/jwks.json'
    const TOKEN_ENDPOINT = 'https://example.com/mcp/oauth/token'

    async function keyPair() {
      const { privateKey, publicKey } = await generateKeyPair('RS256')
      return { privateKey, jwk: { ...(await exportJWK(publicKey)), alg: 'RS256', kid: 'k1' } }
    }

    function serveDocument(document: Record<string, unknown>, jwks?: unknown) {
      const fetched: string[] = []
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL | Request) => {
          const url = String(input instanceof Request ? input.url : input)
          fetched.push(url)
          if (url === JWKS_URI) return Response.json(jwks)
          return Response.json({
            client_id: CIMD,
            client_name: 'Connect',
            redirect_uris: [REDIRECT],
            token_endpoint_auth_method: 'private_key_jwt',
            ...document,
          })
        }),
      )
      return fetched
    }

    function assertion(
      key: CryptoKey,
      { aud = TOKEN_ENDPOINT, ttl = 60 }: { aud?: string; ttl?: number } = {},
    ) {
      return new SignJWT({})
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(CIMD)
        .setSubject(CIMD)
        .setAudience(aud)
        .setJti(crypto.randomUUID())
        .setIssuedAt()
        .setExpirationTime(Math.floor(Date.now() / 1000) + ttl)
        .sign(key)
    }

    const signed = async (key: CryptoKey, options?: { aud?: string; ttl?: number }) => ({
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: await assertion(key, options),
    })

    it('exchanges and refreshes only with an assertion signed by its published key', async () => {
      const { privateKey, jwk } = await keyPair()
      const other = await keyPair()
      serveDocument({ jwks: { keys: [jwk] } })
      const server = app()
      const { location } = await signIn(server, 'alice', CIMD)
      const code = {
        grant_type: 'authorization_code',
        code: location.searchParams.get('code')!,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
      }

      for (const proof of [
        { client_id: CIMD },
        { client_id: CIMD, ...(await signed(other.privateKey)) },
        { client_id: CIMD, ...(await signed(privateKey, { aud: 'https://other.example/token' })) },
        { client_id: CIMD, ...(await signed(privateKey, { ttl: 3600 })) },
      ]) {
        expect(await exchange(server, { ...code, ...proof })).toMatchObject({
          status: 401,
          body: { error: 'invalid_client' },
        })
      }

      // The client is named by the assertion when `client_id` is left out, and the issuer is an accepted audience.
      const tokens = await exchange(server, {
        ...code,
        ...(await signed(privateKey, { aud: RESOURCE })),
      })
      expect(tokens.status).toBe(200)
      expect(await (await server.fetch(mcpCall(tokens.body.access_token))).text()).toContain(
        'alice',
      )

      const refresh = { grant_type: 'refresh_token', refresh_token: tokens.body.refresh_token }
      expect(await exchange(server, { ...refresh, client_id: CIMD })).toMatchObject({
        status: 401,
        body: { error: 'invalid_client' },
      })
      expect((await exchange(server, { ...refresh, ...(await signed(privateKey)) })).status).toBe(
        200,
      )
    })

    it('reads keys from a public jwks_uri and refuses one on a private host', async () => {
      const { privateKey, jwk } = await keyPair()
      const fetched = serveDocument({ jwks_uri: JWKS_URI }, { keys: [jwk] })
      const server = app()
      const { location } = await signIn(server, 'alice', CIMD)
      const tokens = await exchange(server, {
        grant_type: 'authorization_code',
        code: location.searchParams.get('code')!,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
        ...(await signed(privateKey)),
      })
      expect(tokens.status).toBe(200)
      expect(fetched).toContain(JWKS_URI)

      serveDocument({ jwks_uri: 'https://10.0.0.1/jwks.json' })
      const refused = await routes(app(), {
        req: new Request(authorizeUrl(CIMD, await challengeOf(VERIFIER))),
      })
      expect(refused.status).toBe(400)
    })

    it('fetches the document and its key set through the fetch it is given', async () => {
      const { privateKey, jwk } = await keyPair()
      const fetched = serveDocument({ jwks_uri: JWKS_URI }, { keys: [jwk] })
      const pinned = globalThis.fetch
      vi.stubGlobal('fetch', () => Promise.reject(new Error('global fetch')))
      const server = app(undefined, { fetch: pinned })
      const { location } = await signIn(server, 'alice', CIMD)
      const tokens = await exchange(server, {
        grant_type: 'authorization_code',
        code: location.searchParams.get('code')!,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
        ...(await signed(privateKey)),
      })
      expect(tokens.status).toBe(200)
      expect(fetched).toEqual([CIMD, JWKS_URI])
    })

    describe('asking for an app token with client_credentials', () => {
      const appToken = { grant_type: 'client_credentials', scope: 'read admin' }
      const trusted = (
        options: Partial<AccountsOptions> = {},
        authorize?: McpHandlerOptions['authorize'],
      ) =>
        app(authorize, {
          app: ({ clientId, clientName }) =>
            clientId === CIMD ? { sub: 'app:connect', name: clientName } : null,
          ...options,
        })

      it('advertises the grant only when the app trusts app clients', async () => {
        const grants = async (server: Server) =>
          (await fields(await server.oauth.authorizationServerHandler({ req: { method: 'GET' } })))
            .grant_types_supported
        expect(await grants(app())).toBe('authorization_code,refresh_token')
        expect(await grants(trusted())).toBe('authorization_code,refresh_token,client_credentials')
      })

      it('issues an access token without a refresh token to a signed client the app trusts', async () => {
        const { privateKey, jwk } = await keyPair()
        serveDocument({
          jwks: { keys: [jwk] },
          grant_types: ['authorization_code', 'client_credentials'],
        })
        const server = trusted()

        const tokens = await exchange(server, { ...appToken, ...(await signed(privateKey)) })
        expect(tokens.status).toBe(200)
        expect(tokens.body).toMatchObject({
          token_type: 'Bearer',
          scope: 'read admin',
          expires_in: '600',
        })
        expect(tokens.body).not.toHaveProperty('refresh_token')
        expect(await (await server.fetch(mcpCall(tokens.body.access_token))).text()).toContain(
          'app:connect',
        )
        expect(callers.at(-1)).toEqual({ id: 'app:connect', type: 'service' })

        // Without a signature the client is not proven, whatever `app` says.
        expect(await exchange(server, { ...appToken, client_id: CIMD })).toMatchObject({
          status: 401,
          body: { error: 'invalid_client' },
        })
      })

      it('applies authorize to the app as to a user', async () => {
        const { privateKey, jwk } = await keyPair()
        serveDocument({ jwks: { keys: [jwk] }, grant_types: ['client_credentials'] })

        const narrowed = await exchange(
          trusted({}, () => ['read']),
          { ...appToken, ...(await signed(privateKey)) },
        )
        expect(narrowed.body.scope).toBe('read')

        const refused = await exchange(
          trusted({}, (identity) => identity.sub !== 'app:connect'),
          { ...appToken, ...(await signed(privateKey)) },
        )
        expect(refused).toMatchObject({ status: 400, body: { error: 'unauthorized_client' } })
      })

      it('refuses a client the app does not trust or that did not declare the grant', async () => {
        const { privateKey, jwk } = await keyPair()
        serveDocument({ jwks: { keys: [jwk] }, grant_types: ['client_credentials'] })
        const untrusted = trusted({ app: () => null })
        expect(
          await exchange(untrusted, { ...appToken, ...(await signed(privateKey)) }),
        ).toMatchObject({ status: 400, body: { error: 'unauthorized_client' } })

        serveDocument({ jwks: { keys: [jwk] } })
        expect(
          await exchange(trusted(), { ...appToken, ...(await signed(privateKey)) }),
        ).toMatchObject({ status: 400, body: { error: 'unauthorized_client' } })

        serveDocument({ jwks: { keys: [jwk] }, grant_types: ['client_credentials'] })
        expect(await exchange(app(), { ...appToken, ...(await signed(privateKey)) })).toMatchObject(
          { status: 400, body: { error: 'unsupported_grant_type' } },
        )
      })

      it('refuses a public client', async () => {
        const server = trusted()
        const { body } = await register(server)
        expect(await exchange(server, { ...appToken, client_id: body.client_id })).toMatchObject({
          status: 400,
          body: { error: 'unauthorized_client' },
        })
      })
    })

    it('refuses a document with an unknown method or private_key_jwt without keys', async () => {
      const challenge = await challengeOf(VERIFIER)
      for (const document of [
        { token_endpoint_auth_method: 'client_secret_basic' },
        { token_endpoint_auth_method: 'private_key_jwt' },
      ]) {
        serveDocument(document)
        const response = await routes(app(), {
          req: new Request(authorizeUrl(CIMD, challenge)),
        })
        expect(response.status).toBe(400)
      }
    })
  })

  describe("with the app's own consent page", () => {
    const custom = (authorize?: McpHandlerOptions['authorize']) =>
      app(authorize, { consent: '/oauth/consent' })

    async function readRequest(server: Server, browser: Browser, location: string) {
      const page = new URL(location, 'https://example.com')
      expect(page.pathname).toBe('/oauth/consent')
      const response = await browser.send(
        server,
        new Request(
          `https://example.com/mcp/oauth/consent?request=${encodeURIComponent(page.searchParams.get('request')!)}`,
        ),
      )
      return { response, details: (await response.clone().json()) as McpConsentRequest }
    }

    it('sends the browser to the app page, which reads the request and posts the decision', async () => {
      const server = custom(({ sub }) => (sub === 'alice' ? ['read'] : false))
      const browser = new Browser()
      browser.jar.set('app-session', 'alice')
      const { clientId, page } = await start(server, browser, VERIFIER, 'read admin')
      expect(page.status).toBe(302)
      expect(browser.jar.has('__Host-mcp-oauth-csrf')).toBe(true)

      const { response, details } = await readRequest(
        server,
        browser,
        page.headers.get('location')!,
      )
      expect(response.headers.get('access-control-allow-origin')).toBeNull()
      expect(details).toMatchObject({
        clientName: 'Cursor',
        redirectHost: 'client.example',
        localOnly: false,
        resource: RESOURCE,
        scopes: ['read'],
        account: { sub: 'alice', name: 'User alice' },
        form: { action: '/mcp/oauth/authorize' },
      })
      expect(details).not.toHaveProperty('clientHost')

      const back = await browser.send(
        server,
        new Request(
          `https://example.com${details.form.action}`,
          form({ request: details.form.request, csrf: details.form.csrf, action: 'approve' }),
        ),
      )
      const location = new URL(back.headers.get('location')!)
      expect(location.origin + location.pathname).toBe(REDIRECT)
      const tokens = await exchange(server, {
        grant_type: 'authorization_code',
        code: location.searchParams.get('code')!,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
        client_id: clientId,
      })
      expect(tokens.body.scope).toBe('read')
    })

    it('sends a signed-out user to login before redirecting to the app consent page', async () => {
      const server = custom()
      const browser = new Browser()
      const { page: toLogin } = await start(server, browser)
      expect(toLogin.status).toBe(303)
      const login = new URL(toLogin.headers.get('location')!, 'https://example.com')
      expect(login.pathname).toBe('/login')

      browser.jar.set('app-session', 'alice')
      const toConsent = await browser.send(
        server,
        new Request(new URL(login.searchParams.get('redirect')!, 'https://example.com')),
      )
      expect(toConsent.status).toBe(302)
      const { details } = await readRequest(server, browser, toConsent.headers.get('location')!)
      expect(details.account).toEqual({ sub: 'alice', name: 'User alice' })

      const back = await browser.send(
        server,
        new Request(
          `https://example.com${details.form.action}`,
          form({ request: details.form.request, csrf: details.form.csrf, action: 'approve' }),
        ),
      )
      expect(new URL(back.headers.get('location')!).searchParams.get('code')).toBeTruthy()
    })

    it('refuses a forged or expired request and is only served with the option', async () => {
      const server = custom()
      const forged = await routes(server, {
        req: new Request('https://example.com/mcp/oauth/consent?request=forged'),
      })
      expect(forged.status).toBe(400)
      expect(await forged.json()).toMatchObject({ error: 'invalid_request' })
      const builtIn = await routes(app(), {
        req: new Request('https://example.com/mcp/oauth/consent?request=forged'),
      })
      expect(builtIn.status).toBe(404)
    })

    it('needs a path on this site', () => {
      for (const consent of ['https://evil.example/consent', '//evil.example/consent', 'consent']) {
        expect(() => app(undefined, { consent })).toThrow(
          /mcp.INVALID_ACCOUNTS_CONFIG|path on this site/,
        )
      }
    })
  })

  it('reads a secret given as a function once, on first use, and refuses a short one then', async () => {
    const read = vi.fn(async () => SECRET)
    const lazy = app(undefined, { secret: read })
    expect(read).not.toHaveBeenCalled()
    const { body } = await tokensFor(lazy)
    expect(await (await lazy.fetch(mcpCall(body.access_token))).text()).toContain('alice')
    expect(read).toHaveBeenCalledTimes(1)
    // The same secret opens what another instance sealed.
    const other = app(undefined, { secret: () => SECRET })
    expect((await other.fetch(mcpCall(body.access_token))).status).toBe(200)

    const short = app(undefined, { secret: () => 'short' })
    await expect(register(short)).rejects.toMatchObject({
      id: 'mcp.INVALID_ACCOUNTS_CONFIG',
      message: expect.stringContaining('32 characters'),
    })
  })

  it('needs a secret of at least 32 characters and an account with a sub', async () => {
    vi.stubEnv('NITRO_MCP_OAUTH_SECRET', '')
    const options = { resource: RESOURCE, login: '/login', user: () => undefined }
    expect(() => accounts(options)).toThrow(/mcp.INVALID_ACCOUNTS_CONFIG|secret/)
    expect(() => accounts({ ...options, secret: 'short' })).toThrow(/32 characters/)
    vi.stubEnv('NITRO_MCP_OAUTH_SECRET', SECRET)
    const broken = serve(accounts({ ...options, user: () => ({ sub: '' }) }))
    const { body } = await register(broken)
    await expect(
      routes(broken, {
        req: new Request(authorizeUrl(body.client_id, await challengeOf(VERIFIER))),
      }),
    ).rejects.toMatchObject({
      id: 'mcp.INVALID_ACCOUNTS_CONFIG',
      message: expect.stringContaining('non-empty `sub`'),
    })
  })
})
