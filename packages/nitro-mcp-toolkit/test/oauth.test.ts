import { createServer } from 'node:http'
import { H3Event } from 'h3'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import {
  authorizationServerMetadataUrl,
  createMcpHandler,
  createMcpOAuth,
  defineMcpPrompt,
  defineMcpTool,
  protectedResourceMetadataUrl,
} from '../src/runtime/index.ts'
import { callerOf } from '../src/runtime/caller.ts'
import { clerk } from '../src/runtime/oauth/clerk.ts'
import { okta } from '../src/runtime/oauth/okta.ts'
import { workos } from '../src/runtime/oauth/workos.ts'
import { createMcpTestClient, textOf } from '../src/testing/index.ts'
import type { AddressInfo } from 'node:net'
import type { JWK } from 'jose'
import { authFailureDescriptions } from '../src/runtime/oauth.ts'
import type { McpAuthFailure } from '../src/runtime/index.ts'

function ping(url = 'http://localhost:3030/mcp', token?: string): Request {
  return new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  })
}

describe('protectedResourceMetadataUrl', () => {
  it('inserts the well-known prefix in front of the resource path', () => {
    expect(protectedResourceMetadataUrl('https://api.example.com/mcp').href).toBe(
      'https://api.example.com/.well-known/oauth-protected-resource/mcp',
    )
  })

  it('omits the path when the resource is the origin', () => {
    expect(protectedResourceMetadataUrl('https://api.example.com/').href).toBe(
      'https://api.example.com/.well-known/oauth-protected-resource',
    )
  })

  it('allows loopback HTTP', () => {
    expect(protectedResourceMetadataUrl('http://localhost:3030/mcp').href).toBe(
      'http://localhost:3030/.well-known/oauth-protected-resource/mcp',
    )
  })

  it('refuses a public HTTP resource', () => {
    expect(() => protectedResourceMetadataUrl('http://api.example.com/mcp')).toThrow(
      /must be HTTPS/,
    )
  })

  it('refuses a query string', () => {
    expect(() => protectedResourceMetadataUrl('https://api.example.com/mcp?x=1')).toThrow(
      /query or fragment/,
    )
  })
})

describe('authorizationServerMetadataUrl', () => {
  it('inserts the well-known prefix in front of an issuer path', () => {
    expect(authorizationServerMetadataUrl('https://acme.okta.com/oauth2/default').href).toBe(
      'https://acme.okta.com/.well-known/oauth-authorization-server/oauth2/default',
    )
  })

  it('stays at the origin when the issuer has no path', () => {
    expect(authorizationServerMetadataUrl('https://acme.clerk.accounts.dev').href).toBe(
      'https://acme.clerk.accounts.dev/.well-known/oauth-authorization-server',
    )
  })
})

describe('createMcpOAuth', () => {
  it('throws without an authorization server', () => {
    expect(() =>
      createMcpOAuth({
        resource: 'https://api.example.com/mcp',
        issuer: [],
        verify: () => true,
      }),
    ).toThrow(/at least one authorization server/)
  })

  it('requires a resource verifier when audience validation is disabled', () => {
    expect(() =>
      createMcpOAuth({
        resource: 'https://api.example.com/mcp',
        issuer: ['https://auth.example.com'],
        jwt: { jwks: 'https://auth.example.com/jwks', audience: false },
      }),
    ).toThrow(/resource verifier/)
  })

  it('builds metadata and a bearer auth gate', () => {
    const oauth = createMcpOAuth({
      resource: 'https://api.example.com/mcp',
      issuer: ['https://auth.example.com'],
      scopes: ['mcp:read'],
      verify: () => true,
    })

    expect(oauth.metadataPath).toBe('/.well-known/oauth-protected-resource/mcp')
    expect(oauth.auth.schemes).toEqual(['bearer'])
    expect(oauth.auth.resourceMetadataUrl).toBe(
      'https://api.example.com/.well-known/oauth-protected-resource/mcp',
    )
  })

  it('answers RFC 9728 metadata with CORS, including OPTIONS', async () => {
    const oauth = createMcpOAuth({
      resource: 'https://api.example.com/mcp',
      issuer: ['https://auth.example.com'],
      verify: () => true,
    })
    const event = {
      req: new Request('https://api.example.com/.well-known/oauth-protected-resource/mcp', {
        method: 'GET',
      }),
    }

    const response = oauth.metadataHandler(event as never)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(await response.json()).toMatchObject({
      resource: 'https://api.example.com/mcp',
      authorization_servers: ['https://auth.example.com'],
      bearer_methods_supported: ['header'],
    })

    const preflight = oauth.metadataHandler({
      req: new Request('https://api.example.com/.well-known/oauth-protected-resource/mcp', {
        method: 'OPTIONS',
      }),
    } as never)
    expect(preflight.status).toBe(204)
  })

  it('challenges with resource_metadata and refuses a bad token', async () => {
    const oauth = createMcpOAuth({
      resource: 'http://localhost:3030/mcp',
      issuer: ['https://auth.example.com'],
      verify: (token) => token === 'good',
    })
    const handler = createMcpHandler({ auth: oauth.auth })

    const unauthenticated = await handler.fetch(ping())
    expect(unauthenticated.status).toBe(401)
    expect(unauthenticated.headers.get('www-authenticate')).toBe(
      'Bearer realm="mcp", resource_metadata="http://localhost:3030/.well-known/oauth-protected-resource/mcp"',
    )

    const denied = await handler.fetch(ping('http://localhost:3030/mcp', 'nope'))
    expect(denied.status).toBe(401)
  })

  it('lets a verified bearer through, and tools see what verify stashed', async () => {
    const oauth = createMcpOAuth({
      resource: 'http://localhost:3030/mcp',
      issuer: ['https://auth.example.com'],
      verify: (token, event) => {
        if (token !== 'good') return false
        event.context.oauth = { sub: 'ada' }
        return true
      },
    })
    const handler = createMcpHandler({
      auth: oauth.auth,
      tools: [
        defineMcpTool({ name: 'who', handler: (event) => String(event.context.oauth?.sub ?? '') }),
      ],
    })

    await using client = await createMcpTestClient(handler, {
      headers: { authorization: 'Bearer good' },
    })

    expect(textOf(await client.callTool({ name: 'who' }))).toBe('ada')
  })
})

const RESOURCE = 'http://localhost:3030/mcp'
const ISSUER = 'http://127.0.0.1:9999'

describe('the RFC 8414 proxy', () => {
  const options = {
    resource: 'https://example.com/mcp',
    verify: () => true,
  }

  it('proxies an issuer on another origin', () => {
    expect(
      createMcpOAuth({ ...options, issuer: 'https://auth.example.com' }).authorizationServerHandler,
    ).toBeTypeOf('function')
  })

  // The site-root route on the resource origin would fetch itself.
  it('does not proxy an issuer whose metadata is the resource origin root', async () => {
    const oauth = createMcpOAuth({ ...options, issuer: 'https://example.com' })
    const response = await oauth.authorizationServerHandler({
      req: new Request('https://example.com'),
    })
    expect(response.status).toBe(404)
  })

  it('proxies an issuer with a path on the resource origin', () => {
    expect(
      createMcpOAuth({ ...options, issuer: 'https://example.com/api/auth' })
        .authorizationServerHandler,
    ).toBeTypeOf('function')
  })
})

describe('createMcpOAuth jwt', () => {
  let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey']
  let jwksUrl: string
  let closeJwks: () => Promise<void>

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256')
    privateKey = pair.privateKey
    const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ keys: [jwk] }))
    })
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve())
    })
    const { port } = server.address() as AddressInfo
    jwksUrl = `http://127.0.0.1:${port}/jwks`
    closeJwks = () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
  })

  afterAll(() => closeJwks())

  async function sign(
    claims: Record<string, unknown> = {},
    aud: string | false = RESOURCE,
    iss = ISSUER,
  ) {
    let jwt = new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setSubject('ada')
      .setIssuer(iss)
      .setExpirationTime('5m')
    if (aud !== false) jwt = jwt.setAudience(aud)
    return jwt.sign(privateKey)
  }

  function handler(audience?: string | false, authorizedParties?: string[]) {
    const oauth = createMcpOAuth({
      resource: RESOURCE,
      issuer: [ISSUER],
      ...(audience === false ? { verify: () => true } : {}),
      jwt: {
        jwks: jwksUrl,
        ...(audience === undefined ? {} : { audience }),
        ...(authorizedParties ? { authorizedParties } : {}),
      },
    })
    return createMcpHandler({
      auth: oauth.auth,
      tools: [
        defineMcpTool({
          name: 'who',
          handler: (event) => ({
            sub: event.context.oauth?.sub ?? null,
            name: event.context.oauth?.name ?? null,
            azp: event.context.oauth?.azp ?? null,
          }),
        }),
      ],
    })
  }

  it('accepts a JWT signed by the JWKS and stashes claims on event.context.oauth', async () => {
    const token = await sign({ name: 'Ada' })
    await using client = await createMcpTestClient(handler(), {
      headers: { authorization: `Bearer ${token}` },
    })

    expect(JSON.parse(textOf(await client.callTool({ name: 'who' })))).toEqual({
      sub: 'ada',
      name: 'Ada',
      azp: null,
    })
  })

  it('refuses a JWT without an expiration', async () => {
    const token = await new SignJWT({ sub: 'ada' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience(RESOURCE)
      .sign(privateKey)
    expect((await handler().fetch(ping(RESOURCE, token))).status).toBe(401)
  })

  it('refuses an expired JWT and a JWT from another issuer', async () => {
    const expired = await new SignJWT({ sub: 'ada' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience(RESOURCE)
      .setExpirationTime(1)
      .sign(privateKey)
    expect((await handler().fetch(ping(RESOURCE, expired))).status).toBe(401)
    expect(
      (await handler().fetch(ping(RESOURCE, await sign({}, RESOURCE, 'https://other.example.com'))))
        .status,
    ).toBe(401)
  })

  // A 401 would send the client back to sign in, which cannot fix an outage.
  it('answers 503 without a challenge when the key set cannot be fetched', async () => {
    const down = createServer((_req, res) => {
      res.statusCode = 500
      res.end()
    })
    await new Promise<void>((resolve) => {
      down.listen(0, '127.0.0.1', () => resolve())
    })
    const { port } = down.address() as AddressInfo
    const oauth = createMcpOAuth({
      resource: RESOURCE,
      issuer: [ISSUER],
      jwt: { jwks: `http://127.0.0.1:${port}/jwks` },
    })
    try {
      const response = await createMcpHandler({ oauth }).fetch(ping(RESOURCE, await sign()))
      expect(response.status).toBe(503)
      expect(response.headers.has('www-authenticate')).toBe(false)
    } finally {
      await new Promise((resolve) => down.close(resolve))
    }
  })

  describe('says why it refused a token', () => {
    const otherKey = generateKeyPair('RS256')
    const cases: [string, () => Promise<string>, McpAuthFailure][] = [
      [
        'an expired token',
        () =>
          new SignJWT({ sub: 'ada' })
            .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
            .setIssuer(ISSUER)
            .setAudience(RESOURCE)
            .setExpirationTime(1)
            .sign(privateKey),
        'expired',
      ],
      ['another audience', () => sign({}, 'https://other.example.com/mcp'), 'audience_mismatch'],
      ['another issuer', () => sign({}, RESOURCE, 'https://other.example.com'), 'issuer_mismatch'],
      [
        'a token without an expiration',
        () =>
          new SignJWT({ sub: 'ada' })
            .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
            .setIssuer(ISSUER)
            .setAudience(RESOURCE)
            .sign(privateKey),
        'missing_claim',
      ],
      ['a proof-bound token', () => sign({ cnf: { jkt: 'thumbprint' } }), 'proof_bound'],
      [
        'a signature from another key',
        async () =>
          new SignJWT({ sub: 'ada' })
            .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
            .setIssuer(ISSUER)
            .setAudience(RESOURCE)
            .setExpirationTime('5m')
            .sign((await otherKey).privateKey),
        'invalid_signature',
      ],
      ['a token that is not a JWT', async () => 'opaque', 'malformed'],
    ]

    it.each(cases)('%s', async (_, token, reason) => {
      const reasons: unknown[] = []
      const oauth = createMcpOAuth({
        resource: RESOURCE,
        issuer: [ISSUER],
        jwt: { jwks: jwksUrl },
      })
      const response = await createMcpHandler({
        oauth,
        observers: [{ name: 'spy', auth: (decision) => reasons.push(decision.reason) }],
      }).fetch(ping(RESOURCE, await token()))

      expect(response.status).toBe(401)
      expect(reasons).toEqual([reason])
      expect(response.headers.get('www-authenticate')).toBe(
        `Bearer realm="mcp", resource_metadata="http://localhost:3030/.well-known/oauth-protected-resource/mcp", error="invalid_token", error_description="${authFailureDescriptions[reason]}"`,
      )
    })
  })

  it('refuses a JWT bound to another audience', async () => {
    const token = await sign({}, 'https://other.example.com/mcp')
    const response = await handler().fetch(ping(RESOURCE, token))
    expect(response.status).toBe(401)
  })

  it('skips audience when audience is false', async () => {
    const token = await sign({ azp: 'client_abc' }, 'oauth_client')
    await using client = await createMcpTestClient(handler(false), {
      headers: { authorization: `Bearer ${token}` },
    })

    expect(JSON.parse(textOf(await client.callTool({ name: 'who' })))).toMatchObject({
      sub: 'ada',
      azp: 'client_abc',
    })
  })

  it('refuses a token whose azp is not on the allowlist', async () => {
    const token = await sign({ azp: 'other-client' }, false)
    const response = await handler(false, ['client_abc']).fetch(ping(RESOURCE, token))
    expect(response.status).toBe(401)
  })

  it('denies every party for an explicitly empty allowlist', async () => {
    const token = await sign({ azp: 'client_abc' })
    expect((await handler(undefined, []).fetch(ping(RESOURCE, token))).status).toBe(401)
  })

  it.each([
    clerk({ resource: RESOURCE, publishableKey: `pk_test_${btoa('acme.clerk.accounts.dev$')}` }),
    workos({ resource: RESOURCE, issuer: 'https://acme.authkit.app' }),
  ])('checks the connector resource audience against signed tokens ($issuer)', async (setup) => {
    const oauth = createMcpOAuth({
      ...setup,
      resource: `${RESOURCE}/`,
      jwt: { ...setup.jwt, jwks: jwksUrl },
    })
    const endpoint = createMcpHandler({ auth: oauth.auth })
    const issuer = String(setup.issuer)
    const valid = await sign({}, RESOURCE, issuer)
    expect((await endpoint.fetch(ping(RESOURCE, valid))).status).toBe(200)
    for (const audience of ['https://other.example.com/mcp', false] as const) {
      const token = await sign({ azp: 'another-client', org_id: 'another-org' }, audience, issuer)
      expect((await endpoint.fetch(ping(RESOURCE, token))).status).toBe(401)
    }
  })

  it.each([
    clerk({ resource: RESOURCE, publishableKey: `pk_test_${btoa('acme.clerk.accounts.dev$')}` }),
    workos({ resource: RESOURCE, issuer: 'https://acme.authkit.app' }),
  ])(
    'attributes a user token to the user and a client_credentials token to a service ($issuer)',
    async (setup) => {
      const oauth = createMcpOAuth({ ...setup, jwt: { ...setup.jwt, jwks: jwksUrl } })
      const caller = async (claims: Record<string, unknown>) => {
        const event = new H3Event(new Request(RESOURCE))
        const token = await sign(claims, RESOURCE, String(setup.issuer))
        expect(await oauth.auth.validate!({ scheme: 'bearer', token }, event)).toBe(true)
        return callerOf(event)
      }
      expect(await caller({ client_id: 'client_9' })).toEqual({ id: 'ada', type: 'user' })
      expect(await caller({ client_id: 'ada' })).toEqual({ id: 'ada', type: 'service' })
      expect(await caller({ azp: 'ada' })).toEqual({ id: 'ada', type: 'service' })
    },
  )

  it("attributes an Okta call to the user's uid, never to its login, and leaves app tokens anonymous", async () => {
    const setup = okta({ resource: RESOURCE, issuer: 'https://acme.okta.com/oauth2/default' })
    const oauth = createMcpOAuth({ ...setup, jwt: { ...setup.jwt, jwks: jwksUrl } })
    const caller = async (claims: Record<string, unknown>) => {
      const event = new H3Event(new Request(RESOURCE))
      const token = await sign(claims, RESOURCE, String(setup.issuer))
      expect(await oauth.auth.validate!({ scheme: 'bearer', token }, event)).toBe(true)
      return callerOf(event)
    }
    expect(await caller({ sub: 'ada@example.com', uid: '00u1ab2cd' })).toEqual({
      id: '00u1ab2cd',
      type: 'user',
    })
    expect(await caller({ sub: '0oa9client', cid: '0oa9client' })).toBeUndefined()
  })

  it('rejects proof-bound tokens presented without a proof', async () => {
    expect(
      (await handler().fetch(ping(RESOURCE, await sign({ cnf: { jkt: 'bound-key' } })))).status,
    ).toBe(401)
  })

  it('enforces the configured access-token profile', async () => {
    const oauth = createMcpOAuth({
      resource: RESOURCE,
      issuer: [ISSUER],
      jwt: { jwks: jwksUrl, typ: 'at+jwt', requiredClaims: ['azp'] },
    })
    const endpoint = createMcpHandler({ oauth })
    const token = (typ: string, claims: Record<string, unknown>) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k1', typ })
        .setSubject('ada')
        .setIssuer(ISSUER)
        .setAudience(RESOURCE)
        .setExpirationTime('5m')
        .sign(privateKey)
    expect(
      (await endpoint.fetch(ping(RESOURCE, await token('JWT', { azp: 'client' })))).status,
    ).toBe(401)
    expect((await endpoint.fetch(ping(RESOURCE, await token('at+jwt', {})))).status).toBe(401)
    expect(
      (await endpoint.fetch(ping(RESOURCE, await token('at+jwt', { azp: 'client' })))).status,
    ).toBe(200)
  })

  it('refuses a token that is not a JWT', async () => {
    const response = await handler().fetch(ping(RESOURCE, 'nope'))
    expect(response.status).toBe(401)
  })
})

describe('oauth options on createMcpHandler', () => {
  const scoped = (name: string, scopes: string[]) =>
    defineMcpTool({ name, scopes, handler: () => name })

  function serve(oauth: Parameters<typeof createMcpOAuth>[0]) {
    return createMcpHandler({
      oauth,
      tools: [
        scoped('read', ['projects:read']),
        scoped('write', ['projects:read', 'projects:write']),
      ],
    })
  }

  async function advertised(handler: ReturnType<typeof serve>) {
    const metadata = await handler.oauth!.metadataHandler({ req: new Request(RESOURCE) }).json()
    const challenge = (await handler.fetch(ping())).headers.get('www-authenticate')
    return { metadata, challenge }
  }

  const base = { resource: RESOURCE, issuer: 'https://auth.example.com', verify: () => false }

  it('advertises the scopes the definitions declare', async () => {
    const { metadata, challenge } = await advertised(serve(base))
    expect(metadata).toMatchObject({ scopes_supported: ['projects:read', 'projects:write'] })
    expect(challenge).toContain('scope="projects:read projects:write"')
  })

  it('adds extraScopes to the declared scopes', async () => {
    const { metadata, challenge } = await advertised(
      serve({ ...base, extraScopes: ['offline_access'] }),
    )
    expect(metadata).toMatchObject({
      scopes_supported: ['projects:read', 'projects:write', 'offline_access'],
    })
    expect(challenge).toContain('scope="projects:read projects:write offline_access"')
  })

  it('replaces the declared scopes with scopes', async () => {
    const { metadata, challenge } = await advertised(serve({ ...base, scopes: ['projects:read'] }))
    expect(metadata).toMatchObject({ scopes_supported: ['projects:read'] })
    expect(challenge).toContain('scope="projects:read"')
  })

  it('maps each scope to the definitions that require it', () => {
    const handler = createMcpHandler({
      oauth: { ...base, extraScopes: ['offline_access'] },
      tools: [
        scoped('read', ['projects:read']),
        scoped('write', ['projects:read', 'projects:write']),
      ],
      prompts: [
        defineMcpPrompt({ name: 'audit', scopes: ['projects:audit'], handler: () => 'audit' }),
      ],
    })
    expect(handler.oauth?.scopes).toEqual({
      'projects:read': ['read', 'write'],
      'projects:write': ['write'],
      'projects:audit': ['audit'],
      offline_access: [],
    })
  })

  it('exposes the document it advertises, with the declared scopes', async () => {
    const handler = serve({ ...base, extraScopes: ['offline_access'] })
    const { metadata } = await advertised(handler)
    expect(handler.oauth?.metadata).toEqual({
      resource: RESOURCE,
      authorization_servers: ['https://auth.example.com'],
      bearer_methods_supported: ['header'],
      scopes_supported: ['projects:read', 'projects:write', 'offline_access'],
    })
    expect(handler.oauth?.metadata).toEqual(metadata)
    expect(Object.isFrozen(handler.oauth?.metadata.scopes_supported)).toBe(true)
  })

  it('keeps declared scopes in the map when scopes narrows what is advertised', () => {
    expect(serve({ ...base, scopes: ['projects:read'] }).oauth?.scopes).toEqual({
      'projects:read': ['read', 'write'],
      'projects:write': ['write'],
    })
  })

  it('accepts service tokens on an adapter result', async () => {
    const handler = createMcpHandler({
      oauth: workos({
        resource: RESOURCE,
        issuer: 'https://auth.example.com',
        serviceTokens: [
          { token: 'svc-token', claims: { sub: 'service:report', scope: 'projects:read' } },
        ],
      }),
      tools: [
        defineMcpTool({
          name: 'who',
          scopes: ['projects:read'],
          handler: (event) => String(event.context.oauth?.sub),
        }),
      ],
    })
    await using client = await createMcpTestClient(handler, {
      headers: { authorization: 'Bearer svc-token' },
    })
    expect(textOf(await client.callTool({ name: 'who' }))).toBe('service:report')
    expect((await handler.fetch(ping(RESOURCE, 'other'))).status).toBe(401)
  })
})

describe('JWKS discovery', () => {
  let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey']
  let origin: string
  let documents: Record<string, (origin: string) => unknown>
  let close: () => Promise<void>

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256')
    privateKey = pair.privateKey
    const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
    const server = createServer((req, res) => {
      const body = req.url === '/keys' ? { keys: [jwk] } : documents[req.url ?? '']?.(origin)
      res.statusCode = body ? 200 : 404
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(body ?? {}))
    })
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve())
    })
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    close = () => new Promise((resolve) => server.close(() => resolve()))
  })

  afterAll(() => close())

  async function status(issuer = origin) {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setSubject('ada')
      .setIssuer(origin)
      .setAudience(RESOURCE)
      .setExpirationTime('5m')
      .sign(privateKey)
    const handler = createMcpHandler({ oauth: { resource: RESOURCE, issuer } })
    return (await handler.fetch(ping(RESOURCE, token))).status
  }

  const rfc8414 = '/.well-known/oauth-authorization-server'
  const oidc = '/.well-known/openid-configuration'

  it('reads jwks_uri from RFC 8414 metadata', async () => {
    documents = { [rfc8414]: (issuer) => ({ issuer, jwks_uri: `${issuer}/keys` }) }
    expect(await status()).toBe(200)
  })

  it('falls back to OpenID discovery', async () => {
    documents = { [oidc]: (issuer) => ({ issuer, jwks_uri: `${issuer}/keys` }) }
    expect(await status()).toBe(200)
  })

  it('answers 503 when the metadata names another issuer', async () => {
    documents = {
      [rfc8414]: () => ({ issuer: 'https://evil.example.com', jwks_uri: `${origin}/keys` }),
    }
    expect(await status()).toBe(503)
  })

  it('answers 503 when no metadata is published', async () => {
    documents = {}
    expect(await status()).toBe(503)
  })

  it('refuses several issuers without jwt.jwks', () => {
    expect(() =>
      createMcpOAuth({ resource: RESOURCE, issuer: [origin, 'https://auth.example.com'] }),
    ).toThrow(/Several issuers need an explicit `jwt.jwks`/)
  })
})

describe('OAuth URLs on the site origin', () => {
  const ORIGIN_ENV = [
    'NUXT_PUBLIC_SITE_URL',
    'NUXT_SITE_URL',
    'NITRO_PUBLIC_SITE_URL',
    'VERCEL_ENV',
    'VERCEL_PROJECT_PRODUCTION_URL',
    'VERCEL_BRANCH_URL',
    'VERCEL_URL',
    'NODE_ENV',
    'PORT',
    'NITRO_PORT',
    'NUXT_PORT',
  ]

  function withEnv(env: Partial<Record<string, string>>) {
    for (const name of ORIGIN_ENV) vi.stubEnv(name, env[name] ?? '')
  }

  async function advertised(env: Partial<Record<string, string>>, resource = '/mcp') {
    withEnv(env)
    const oauth = createMcpOAuth({
      resource,
      issuer: 'https://auth.example.com',
      verify: () => true,
    })
    return oauth.metadataHandler({ req: { method: 'GET' } }).json()
  }

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each([
    [
      'the site URL first, without its path',
      {
        NUXT_PUBLIC_SITE_URL: 'https://app.example.com/base/',
        VERCEL_ENV: 'production',
        VERCEL_PROJECT_PRODUCTION_URL: 'prod.example.com',
      },
      'https://app.example.com/mcp',
    ],
    [
      'the Nitro site URL',
      { NITRO_PUBLIC_SITE_URL: 'https://nitro.example.com' },
      'https://nitro.example.com/mcp',
    ],
    [
      'the production domain, not the deployment URL',
      {
        VERCEL_ENV: 'production',
        VERCEL_PROJECT_PRODUCTION_URL: 'prod.example.com',
        VERCEL_URL: 'app-abc123.vercel.app',
      },
      'https://prod.example.com/mcp',
    ],
    [
      'the branch URL in a preview',
      {
        VERCEL_ENV: 'preview',
        VERCEL_BRANCH_URL: 'app-git-feat.vercel.app',
        VERCEL_URL: 'app-abc123.vercel.app',
      },
      'https://app-git-feat.vercel.app/mcp',
    ],
    [
      'localhost on PORT in development',
      { NODE_ENV: 'development', PORT: '4000' },
      'http://localhost:4000/mcp',
    ],
    [
      'localhost:3000 by default in development',
      { NODE_ENV: 'development' },
      'http://localhost:3000/mcp',
    ],
  ])('resolves a path against %s', async (_case, env, expected) => {
    expect(await advertised(env)).toMatchObject({ resource: expected })
  })

  it('takes an absolute resource as written, with no origin configured', async () => {
    expect(await advertised({}, 'https://api.example.com/mcp')).toMatchObject({
      resource: 'https://api.example.com/mcp',
    })
  })

  it.each([{}, { NODE_ENV: 'production' }, { VERCEL_ENV: 'development' }])(
    'refuses a path when no origin is configured: %j',
    async (env) => {
      await expect(advertised(env)).rejects.toThrow(
        /public origin it is relative to is not configured\.[\s\S]*NITRO_PUBLIC_SITE_URL/,
      )
    },
  )

  it('refuses a plain http site URL off loopback', async () => {
    await expect(advertised({ NUXT_PUBLIC_SITE_URL: 'http://app.example.com' })).rejects.toThrow(
      /`NUXT_PUBLIC_SITE_URL` must be HTTPS/,
    )
  })

  it('does not treat a protocol-relative URL as a path', async () => {
    await expect(
      advertised({ NUXT_PUBLIC_SITE_URL: 'https://app.example.com' }, '//attacker.example/mcp'),
    ).rejects.toThrow(/not an absolute URL/)
  })

  it('resolves the issuer and its key set on the same origin', async () => {
    withEnv({ NUXT_PUBLIC_SITE_URL: 'https://app.example.com' })
    const oauth = createMcpOAuth({
      resource: '/mcp',
      issuer: '/api/auth',
      jwt: { jwks: '/api/auth/jwks' },
    })
    expect(await oauth.metadataHandler({ req: { method: 'GET' } }).json()).toEqual({
      resource: 'https://app.example.com/mcp',
      authorization_servers: ['https://app.example.com/api/auth'],
      bearer_methods_supported: ['header'],
    })
  })

  it('requires a resource outside mcp()', () => {
    withEnv({ NUXT_PUBLIC_SITE_URL: 'https://app.example.com' })
    expect(() => createMcpOAuth({ issuer: 'https://auth.example.com' })).toThrow(
      /`resource` is required outside `mcp\(\)`/,
    )
  })
})

describe('the authorization server check in development', () => {
  let origin: string
  let requests: string[]
  const server = createServer((request, response) => {
    requests.push(request.url!)
    const issuer = `${origin}${request.url!.replace('/.well-known/oauth-authorization-server', '')}`
    const documents: Record<string, object> = {
      '/refresh': {
        issuer,
        grant_types_supported: ['authorization_code', 'refresh_token'],
        scopes_supported: ['openid', 'mcp:read'],
      },
      '/offline': {
        issuer,
        grant_types_supported: ['authorization_code', 'refresh_token'],
        scopes_supported: ['openid', 'offline_access'],
      },
      '/elsewhere': { issuer: origin, grant_types_supported: ['authorization_code'] },
    }
    const document = documents[request.url!.replace('/.well-known/oauth-authorization-server', '')]
    response.writeHead(document ? 200 : 404, { 'content-type': 'application/json' })
    response.end(JSON.stringify(document ?? {}))
  })

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  async function warningsFor(path: string, env = 'development') {
    vi.stubEnv('NODE_ENV', env)
    requests = []
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const oauth = createMcpOAuth({
      resource: 'http://localhost/mcp',
      issuer: `${origin}${path}`,
      jwt: { jwks: `${origin}/jwks` },
    })
    oauth.metadataHandler({ req: { method: 'GET' } })
    oauth.metadataHandler({ req: { method: 'GET' } })
    if (env === 'development')
      await vi.waitFor(() => expect(warn.mock.calls.length + requests.length).toBeGreaterThan(0))
    await new Promise((resolve) => setTimeout(resolve, 50))
    // Earlier suites stub development too, and their checks settle in the background.
    return warn.mock.calls
      .map(([message]) => String(message))
      .filter((message) => message.includes(origin))
  }

  it('warns once when refresh tokens are offered without offline_access', async () => {
    const warnings = await warningsFor('/refresh')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('not the `offline_access` scope')
    expect(requests).toEqual(['/.well-known/oauth-authorization-server/refresh'])
  })

  it('stays quiet when the authorization server offers offline_access', async () => {
    expect(await warningsFor('/offline')).toEqual([])
  })

  it('warns when the metadata names another issuer', async () => {
    const [warning] = await warningsFor('/elsewhere')
    expect(warning).toContain(`names the issuer "${origin}"`)
    expect(warning).toContain(`expects ${origin}/elsewhere`)
  })

  it('warns when clients would find no metadata', async () => {
    const [warning] = await warningsFor('/api/auth')
    expect(warning).toContain('cannot discover the authorization server')
    expect(requests).toEqual([
      '/.well-known/oauth-authorization-server/api/auth',
      '/api/auth/.well-known/openid-configuration',
    ])
  })

  it('reads nothing outside development', async () => {
    expect(await warningsFor('/refresh', 'production')).toEqual([])
    expect(requests).toEqual([])
  })
})
