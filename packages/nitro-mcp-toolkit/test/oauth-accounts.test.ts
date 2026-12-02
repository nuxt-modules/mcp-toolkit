import { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMcpHandler, defineMcpTool } from '../src/runtime/index.ts'
import { accounts } from '../src/runtime/oauth/accounts.ts'
import { github, upstreamToken } from '../src/runtime/oauth/github.ts'
import type { McpHandlerOptions } from '../src/runtime/index.ts'
import type { McpOAuthServer } from '../src/runtime/oauth/server.ts'

const RESOURCE = 'https://example.com/mcp'
const REDIRECT = 'https://client.example/callback'
const CIMD = 'https://client.example/oauth/client.json'
const encoder = new TextEncoder()

type Server = ReturnType<typeof serve>

function serve(
  oauth: McpOAuthServer,
  scopes = ['repos'],
  authorize?: McpHandlerOptions['authorize'],
) {
  return createMcpHandler({
    oauth,
    ...(authorize ? { authorize } : {}),
    tools: [
      defineMcpTool({
        name: 'whoami',
        scopes: [scopes[0]!],
        handler: (event) =>
          `${event.context.oauth?.login ?? event.context.oauth?.sub} ${event.context.oauth?.login ? upstreamToken(event) : ''}`,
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

// GitHub as an App with expiring user tokens: a refresh token works once.
function fakeGitHub() {
  const codes = new Map<string, string>()
  const access = new Set<string>()
  const refresh = new Set<string>()
  const revoked: string[] = []
  const fetched: string[] = []
  let serial = 0
  let cimd: unknown = {
    client_id: CIMD,
    client_name: 'Docs Client',
    redirect_uris: ['http://127.0.0.1:3000/callback'],
  }

  const pair = () => {
    serial++
    access.add(`gho_${serial}`)
    refresh.add(`ghr_${serial}`)
    return {
      access_token: `gho_${serial}`,
      refresh_token: `ghr_${serial}`,
      expires_in: 28800,
      refresh_token_expires_in: 15897600,
    }
  }

  const handler = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    fetched.push(url.href)
    if (url.href === CIMD) return Response.json(cimd)
    if (url.href === 'https://github.com/login/oauth/access_token') {
      const body = new URLSearchParams(String(init?.body))
      if (body.get('client_secret') !== 'gh-secret') return Response.json({ error: 'bad' })
      if (body.get('grant_type') === 'refresh_token') {
        const token = body.get('refresh_token')!
        if (!refresh.delete(token)) return Response.json({ error: 'bad_refresh_token' })
        return Response.json(pair())
      }
      const challenge = codes.get(body.get('code')!)
      codes.delete(body.get('code')!)
      if (!challenge || challenge !== (await challengeOf(body.get('code_verifier')!)))
        return Response.json({ error: 'bad_verification_code' })
      return Response.json(pair())
    }
    if (url.href === 'https://api.github.com/user') {
      const token = new Headers(init?.headers).get('authorization')?.slice(7)
      if (!token || !access.has(token)) return new Response(null, { status: 401 })
      return Response.json({ id: 42, login: 'octocat', name: 'Mona', avatar_url: 'https://a/42' })
    }
    if (url.href === 'https://api.github.com/applications/gh-id/token') {
      const { access_token } = JSON.parse(String(init?.body))
      revoked.push(access_token)
      access.delete(access_token)
      return new Response(null, { status: 204 })
    }
    throw new Error(`unexpected fetch ${url.href}`)
  }

  return {
    handler,
    codes,
    revoked,
    fetched,
    setCimd: (document: unknown) => (cimd = document),
  }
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

function setup(resource = RESOURCE) {
  return serve(github({ resource, clientId: 'gh-id', clientSecret: 'gh-secret' }))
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

async function signIn(
  proxy: Server,
  gh: ReturnType<typeof fakeGitHub>,
  browser = new Browser(),
  clientId?: string,
  extra: Record<string, string> = {},
) {
  const id = clientId ?? (await register(proxy)).body.client_id
  let response = await browser.send(
    proxy,
    new Request(authorizeUrl(id, await challengeOf(VERIFIER), extra)),
  )
  if (response.status === 200) {
    const html = await response.text()
    const field = (name: string) => html.match(new RegExp(`name="${name}" value="([^"]+)"`))![1]!
    response = await browser.send(
      proxy,
      new Request(
        'https://example.com/mcp/oauth/authorize',
        form({ request: field('request'), csrf: field('csrf'), action: 'approve' }),
      ),
    )
  }
  expect(response.status).toBe(303)
  const upstream = new URL(response.headers.get('location')!)
  expect(upstream.origin + upstream.pathname).toBe('https://github.com/login/oauth/authorize')
  gh.codes.set('gh-code', upstream.searchParams.get('code_challenge')!)
  const back = await browser.send(
    proxy,
    new Request(
      `https://example.com/mcp/oauth/callback/github?code=gh-code&state=${upstream.searchParams.get('state')}`,
    ),
  )
  // GitHub sends the browser back to the authorization request, which now issues the code.
  expect(back.status).toBe(303)
  const resumed = await browser.send(
    proxy,
    new Request(new URL(back.headers.get('location')!, 'https://example.com')),
  )
  const location = new URL(resumed.headers.get('location')!)
  return { clientId: id, location, browser }
}

async function exchange(proxy: Server, body: Record<string, string>) {
  const response = await routes(proxy, {
    req: new Request('https://example.com/mcp/oauth/token', form(body)),
  })
  return { status: response.status, body: await fields(response) }
}

function mcpCall(token: string, version = '2026-07-28', tool = 'whoami') {
  return new Request(RESOURCE, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': version,
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: tool, arguments: {} },
    }),
  })
}

describe('github() OAuth proxy', () => {
  let gh: ReturnType<typeof fakeGitHub>

  beforeEach(() => {
    gh = fakeGitHub()
    vi.stubGlobal('fetch', vi.fn(gh.handler))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it("publishes RFC 8414 metadata with the endpoint as issuer and its tools' scopes", async () => {
    const response = await setup().oauth.authorizationServerHandler({ req: { method: 'GET' } })
    expect(setup().oauth.metadata.authorization_servers).toEqual([RESOURCE])
    expect(await response.json()).toMatchObject({
      issuer: RESOURCE,
      authorization_endpoint: 'https://example.com/mcp/oauth/authorize',
      token_endpoint: 'https://example.com/mcp/oauth/token',
      registration_endpoint: 'https://example.com/mcp/oauth/register',
      code_challenge_methods_supported: ['S256'],
      client_id_metadata_document_supported: true,
      scopes_supported: ['repos'],
    })
  })

  it('signs a client in through consent and GitHub, then serves a tool with the GitHub token', async () => {
    const proxy = setup()
    const { clientId, location } = await signIn(proxy, gh, undefined, undefined, {
      scope: 'repos offline_access',
    })
    expect(location.origin + location.pathname).toBe(REDIRECT)
    expect(location.searchParams.get('state')).toBe('client-state')
    expect(location.searchParams.get('iss')).toBe(RESOURCE)

    const tokens = await exchange(proxy, {
      grant_type: 'authorization_code',
      code: location.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      client_id: clientId,
      resource: RESOURCE,
    })
    expect(tokens.status).toBe(200)
    expect(tokens.body).toMatchObject({ token_type: 'Bearer', expires_in: '600', scope: 'repos' })
    expect(tokens.body.access_token).not.toContain('gho_')

    const handler = proxy
    for (const version of ['2026-07-28', '2025-11-25']) {
      const response = await handler.fetch(mcpCall(tokens.body.access_token, version))
      expect(response.status).toBe(200)
      expect(await response.text()).toContain('octocat gho_1')
    }
    expect((await handler.fetch(mcpCall('gho_1'))).status).toBe(401)
  })

  it('asks for consent before every GitHub sign-in, so GitHub never approves a client silently', async () => {
    const proxy = setup()
    const { browser, clientId } = await signIn(proxy, gh)
    const again = await browser.send(
      proxy,
      new Request(authorizeUrl(clientId, await challengeOf(VERIFIER))),
    )
    expect(again.status).toBe(200)
    expect(await again.text()).toContain('You will sign in with GitHub next.')
  })

  it('shows the client and redirect host on a page that cannot be framed', async () => {
    const proxy = setup()
    const { body } = await register(proxy)
    const response = await routes(proxy, {
      req: new Request(authorizeUrl(body.client_id, await challengeOf(VERIFIER))),
    })
    const html = await response.text()
    expect(html).toContain('Connect Cursor?')
    expect(html).toContain('client.example')
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(response.headers.get('x-frame-options')).toBe('DENY')
  })

  it('refuses an approval posted without the consent page cookie', async () => {
    const proxy = setup()
    const { body } = await register(proxy)
    const page = await (
      await routes(proxy, {
        req: new Request(authorizeUrl(body.client_id, await challengeOf(VERIFIER))),
      })
    ).text()
    const field = (name: string) => page.match(new RegExp(`name="${name}" value="([^"]+)"`))![1]!
    const response = await routes(proxy, {
      req: new Request(
        'https://example.com/mcp/oauth/authorize',
        form({ request: field('request'), csrf: field('csrf'), action: 'approve' }),
      ),
    })
    expect(response.status).toBe(403)
    expect(response.headers.get('location')).toBeNull()
  })

  it('never redirects to an unregistered or non-loopback http redirect URI', async () => {
    const proxy = setup()
    const { body } = await register(proxy, [REDIRECT, 'http://127.0.0.1:3000/cb', 'cursor://cb'])
    const challenge = await challengeOf(VERIFIER)
    for (const redirect of [
      'https://evil.example/callback',
      'https://client.example/callback/other',
      'cursor://cb',
    ]) {
      const response = await routes(proxy, {
        req: new Request(authorizeUrl(body.client_id, challenge, { redirect_uri: redirect })),
      })
      expect(response.status).toBe(400)
      expect(response.headers.get('location')).toBeNull()
    }
    const loopback = await routes(proxy, {
      req: new Request(
        authorizeUrl(body.client_id, challenge, { redirect_uri: 'http://127.0.0.1:51234/cb' }),
      ),
    })
    expect(loopback.status).toBe(200)

    const refused = await register(proxy, ['http://evil.example/cb'])
    expect(refused.response.status).toBe(400)
    expect((await register(proxy, ['javascript:alert(1)', REDIRECT])).response.status).toBe(400)
  })

  it('refuses a code with the wrong verifier, client or redirect', async () => {
    const proxy = setup()
    const { clientId, location } = await signIn(proxy, gh)
    const code = location.searchParams.get('code')!
    const base = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id: clientId,
    }
    const other = (await register(proxy)).body.client_id
    for (const body of [
      { ...base, code_verifier: 'w'.repeat(43) },
      { ...base, code_verifier: VERIFIER, client_id: other },
      { ...base, code_verifier: VERIFIER, redirect_uri: 'https://client.example/other' },
      { ...base, code_verifier: VERIFIER, resource: 'https://example.com/admin/mcp' },
    ]) {
      expect((await exchange(proxy, body)).body.error).toMatch(/invalid_grant|invalid_target/)
    }
  })

  it('rotates refresh tokens and refuses a replayed one through GitHub', async () => {
    const proxy = setup()
    const { clientId, location } = await signIn(proxy, gh)
    const first = await exchange(proxy, {
      grant_type: 'authorization_code',
      code: location.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      client_id: clientId,
    })
    const refresh = { grant_type: 'refresh_token', client_id: clientId }
    const second = await exchange(proxy, { ...refresh, refresh_token: first.body.refresh_token })
    expect(second.status).toBe(200)
    expect(second.body.refresh_token).not.toBe(first.body.refresh_token)

    const replay = await exchange(proxy, { ...refresh, refresh_token: first.body.refresh_token })
    expect(replay).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
    expect(
      (await exchange(proxy, { ...refresh, refresh_token: second.body.access_token })).body.error,
    ).toBe('invalid_grant')
  })

  it('binds tokens to their resource and to their purpose', async () => {
    const proxy = setup()
    const admin = setup('https://example.com/admin/mcp')
    const { clientId, location } = await signIn(proxy, gh)
    const tokens = await exchange(proxy, {
      grant_type: 'authorization_code',
      code: location.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      client_id: clientId,
    })
    const status = async (server: Server, token: string) =>
      (await server.fetch(mcpCall(token))).status
    expect(await status(proxy, tokens.body.access_token)).toBe(200)
    expect(await status(admin, tokens.body.access_token)).toBe(401)
    expect(await status(proxy, tokens.body.refresh_token)).toBe(401)
    expect(await status(proxy, clientId)).toBe(401)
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

  it('revokes the GitHub token behind a refresh token', async () => {
    const proxy = setup()
    const { clientId, location } = await signIn(proxy, gh)
    const tokens = await exchange(proxy, {
      grant_type: 'authorization_code',
      code: location.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      client_id: clientId,
    })
    const response = await routes(proxy, {
      req: new Request(
        'https://example.com/mcp/oauth/revoke',
        form({ token: tokens.body.refresh_token }),
      ),
    })
    expect(response.status).toBe(200)
    expect(gh.revoked).toEqual(['gho_1'])
  })

  it('accepts a client metadata document whose client_id matches its URL', async () => {
    const proxy = setup()
    const challenge = await challengeOf(VERIFIER)
    const cimd = (redirect = 'http://127.0.0.1:61000/callback') =>
      routes(proxy, {
        req: new Request(authorizeUrl(CIMD, challenge, { redirect_uri: redirect })),
      })
    const response = await cimd()
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('only receives sign-ins on this computer')

    gh.setCimd({
      client_id: 'https://other.example/c.json',
      client_name: 'X',
      redirect_uris: [REDIRECT],
    })
    const mismatched = setup()
    expect(
      (
        await routes(mismatched, {
          req: new Request(authorizeUrl(CIMD, challenge, { redirect_uri: REDIRECT })),
        })
      ).status,
    ).toBe(400)

    gh.fetched.length = 0
    const privateHost = await routes(proxy, {
      req: new Request(authorizeUrl('https://10.0.0.1/client.json', challenge)),
    })
    expect(privateHost.status).toBe(400)
    expect(gh.fetched).toEqual([])
  })

  it('reads its GitHub credentials from the environment and refuses to start without them', () => {
    vi.stubEnv('NUXT_OAUTH_GITHUB_CLIENT_ID', '')
    vi.stubEnv('NITRO_OAUTH_GITHUB_CLIENT_ID', '')
    expect(() => github({ resource: RESOURCE })).toThrow(/mcp.INVALID_GITHUB_CONFIG|client ID/)
    vi.stubEnv('NUXT_OAUTH_GITHUB_CLIENT_ID', 'gh-id')
    vi.stubEnv('NUXT_OAUTH_GITHUB_CLIENT_SECRET', 'gh-secret')
    expect(serve(github({ resource: RESOURCE })).oauth.metadata.authorization_servers).toEqual([
      RESOURCE,
    ])
    expect(() => github({ resource: RESOURCE, secret: 'short' })).toThrow(/32 characters/)
  })
})

describe('accounts()', () => {
  const SECRET = 's'.repeat(32)
  const app = (authorize?: McpHandlerOptions['authorize']) =>
    serve(
      accounts({
        resource: RESOURCE,
        secret: SECRET,
        login: '/login',
        user: (event) => {
          const sub = event.req.headers.get('cookie')?.match(/app-session=(\w+)/)?.[1]
          return sub ? { sub, name: `User ${sub}` } : undefined
        },
      }),
      ['read', 'admin'],
      authorize,
    )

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
    const call = mcpCall(tokens.body.access_token)
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'admin', arguments: {} },
    })
    expect(
      await (await handler.fetch(new Request(call, { method: 'POST', body }))).text(),
    ).toContain('-32003')

    const refreshed = await exchange(server, {
      grant_type: 'refresh_token',
      refresh_token: tokens.body.refresh_token,
      client_id: clientId,
    })
    expect(await (await handler.fetch(mcpCall(refreshed.body.access_token))).text()).toContain(
      'alice',
    )
  })

  it('sends a signed-out user to the login page, then resumes the approved request', async () => {
    const server = app()
    const browser = new Browser()
    const { url, page } = await start(server, browser)
    expect(await page.clone().text()).toContain('You will sign in next.')

    const toLogin = await approve(server, browser, page)
    expect(toLogin.status).toBe(303)
    const login = new URL(toLogin.headers.get('location')!, 'https://example.com')
    expect(login.pathname).toBe('/login')
    const returnTo = login.searchParams.get('redirect')!
    expect(returnTo).toBe(`/mcp/oauth/authorize${new URL(url).search}`)

    browser.jar.set('app-session', 'alice')
    const resumed = await browser.send(
      server,
      new Request(new URL(returnTo, 'https://example.com')),
    )
    expect(new URL(resumed.headers.get('location')!).searchParams.get('code')).toBeTruthy()
  })

  it('applies an approval made before sign-in only to the request it approved', async () => {
    const server = app()
    const browser = new Browser()
    const { clientId, page } = await start(server, browser)
    await approve(server, browser, page)
    browser.jar.set('app-session', 'alice')
    const other = authorizeUrl(clientId, await challengeOf('o'.repeat(43)))
    expect((await browser.send(server, new Request(other))).status).toBe(200)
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

  it('asks again for scopes beyond those remembered or approved before sign-in', async () => {
    const server = app()
    const browser = new Browser()
    browser.jar.set('app-session', 'alice')
    const { clientId, url, page } = await start(server, browser)
    await approve(server, browser, page)
    const wider = authorizeUrl(clientId, await challengeOf(VERIFIER), { scope: 'read admin' })
    expect((await browser.send(server, new Request(wider))).status).toBe(200)
    expect((await browser.send(server, new Request(url))).status).toBe(302)

    const signedOut = new Browser()
    const pending = await start(server, signedOut)
    await approve(server, signedOut, pending.page)
    signedOut.jar.set('app-session', 'alice')
    const resumed = authorizeUrl(pending.clientId, await challengeOf(VERIFIER), {
      scope: 'read admin',
    })
    expect((await signedOut.send(server, new Request(resumed))).status).toBe(200)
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

    const signIn = async (sub: string) => {
      const browser = new Browser()
      browser.jar.set('app-session', sub)
      const { clientId, page } = await start(server, browser, VERIFIER, 'read admin')
      if (page.status !== 200) return { page }
      const html = await page.clone().text()
      const location = new URL((await approve(server, browser, page)).headers.get('location')!)
      const tokens = await exchange(server, {
        grant_type: 'authorization_code',
        code: location.searchParams.get('code')!,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
        client_id: clientId,
      })
      return { page, html, tokens: tokens.body }
    }

    const bob = await signIn('bob')
    expect(bob.html).toContain('<dt>Access</dt><dd>read</dd>')
    expect(bob.tokens!.scope).toBe('read')

    const alice = await signIn('alice')
    expect(alice.tokens!.scope).toBe('read admin')
    const call = (tool: string, token = alice.tokens!.access_token) => {
      const request = mcpCall(token, undefined, tool)
      request.headers.set('mcp-method', 'tools/call')
      request.headers.set('mcp-name', tool)
      const body = {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: tool,
          arguments: {},
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }
      return server.fetch(new Request(request, { body: JSON.stringify(body) }))
    }
    expect(await (await call('admin')).text()).toContain('admin')

    // A scope the user may have but the token lacks: the client is asked to sign in for it.
    roles.set('bob', ['read', 'admin'])
    const stepUp = await call('admin', bob.tokens!.access_token)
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
    const { page } = await signIn('alice')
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

  it('needs a secret of at least 32 characters and an account with a sub', async () => {
    vi.stubEnv('NUXT_MCP_OAUTH_SECRET', '')
    vi.stubEnv('NITRO_MCP_OAUTH_SECRET', '')
    const options = { resource: RESOURCE, login: '/login', user: () => undefined }
    expect(() => accounts(options)).toThrow(/mcp.INVALID_ACCOUNTS_CONFIG|secret/)
    expect(() => accounts({ ...options, secret: 'short' })).toThrow(/32 characters/)
    vi.stubEnv('NUXT_MCP_OAUTH_SECRET', SECRET)
    const broken = serve(accounts({ ...options, user: () => ({ sub: '' }) }))
    const { body } = await register(broken)
    await expect(
      routes(broken, {
        req: new Request(authorizeUrl(body.client_id, await challengeOf(VERIFIER))),
      }),
    ).rejects.toThrow(/non-empty `sub`/)
    vi.unstubAllEnvs()
  })
})
