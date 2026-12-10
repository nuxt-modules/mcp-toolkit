import { createServer } from 'node:http'
import { H3Event } from 'h3'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { callerOf } from '../src/runtime/caller.ts'
import { createMcpOAuth } from '../src/runtime/oauth.ts'
import type { McpOAuth } from '../src/runtime/oauth.ts'
import { betterAuth } from '../src/runtime/oauth/better-auth.ts'

const RESOURCE = 'https://api.example.com/mcp'
const ISSUER = 'https://auth.example.com/api/auth'

describe('betterAuth', () => {
  let jwks: string
  let sign: (claims?: Record<string, unknown>, typ?: string) => Promise<string>
  let close: (() => Promise<void>) | undefined

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair('ES256')
    const key = { ...(await exportJWK(publicKey)), kid: 'better-auth-test', alg: 'ES256' }
    const server = createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      if (req.url === '/jwks/unavailable') {
        res.writeHead(503)
        res.end(JSON.stringify({ error: 'unavailable' }))
        return
      }
      res.end(JSON.stringify({ keys: [key] }))
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing JWKS server address')
    jwks = `http://127.0.0.1:${address.port}/jwks`
    close = () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    sign = (claims = {}, typ = 'at+jwt') =>
      new SignJWT({
        iss: ISSUER,
        aud: RESOURCE,
        sub: 'alice',
        azp: 'mcp-client',
        scope: 'mcp:read',
        exp: Math.floor(Date.now() / 1000) + 300,
        ...claims,
      })
        .setProtectedHeader({ alg: 'ES256', kid: key.kid, ...(typ ? { typ } : {}) })
        .sign(privateKey)
  })

  afterAll(async () => close?.())

  function setup() {
    return createMcpOAuth(betterAuth({ resource: RESOURCE, issuer: ISSUER, jwks }))
  }

  function event() {
    return new H3Event(new Request(RESOURCE))
  }

  function validate(oauth: McpOAuth, token: string, request: H3Event) {
    return oauth.auth.validate!({ scheme: 'bearer', token }, request)
  }

  it('defaults to the provider on this site, issuing and serving keys under /api/auth', async () => {
    vi.stubEnv('NUXT_PUBLIC_SITE_URL', 'https://app.example.com')
    try {
      const options = betterAuth({ resource: '/mcp', scopes: ['mcp:read'] })
      expect(options).toEqual({
        resource: '/mcp',
        issuer: '/api/auth',
        subjectIsUserId: true,
        jwt: { jwks: '/api/auth/jwks', typ: 'at+jwt', requiredClaims: ['azp'] },
        scopes: ['mcp:read'],
      })
      const oauth = createMcpOAuth(options)
      expect(await oauth.metadataHandler(event()).json()).toEqual({
        resource: 'https://app.example.com/mcp',
        authorization_servers: ['https://app.example.com/api/auth'],
        bearer_methods_supported: ['header'],
        scopes_supported: ['mcp:read'],
      })
      expect(betterAuth({ basePath: '/auth/' })).toMatchObject({
        issuer: '/auth',
        jwt: { jwks: '/auth/jwks' },
      })
      expect(betterAuth({ basePath: '/' })).toMatchObject({ issuer: '/', jwt: { jwks: '/jwks' } })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('verifies the resource audience advertised for a URL with a trailing slash', async () => {
    const oauth = createMcpOAuth(betterAuth({ resource: `${RESOURCE}/`, issuer: ISSUER, jwks }))
    expect(await oauth.metadataHandler(event()).json()).toMatchObject({ resource: RESOURCE })
    const request = event()
    expect(await validate(oauth, await sign(), request)).toBe(true)
    expect(request.context.oauth?.aud).toBe(RESOURCE)
  })

  it('verifies a signed access token and publishes its claims', async () => {
    const request = event()
    expect(await validate(setup(), await sign(), request)).toBe(true)
    expect(request.context.oauth).toMatchObject({
      sub: 'alice',
      iss: ISSUER,
      aud: RESOURCE,
      scope: 'mcp:read',
      azp: 'mcp-client',
    })
    // Better Auth's `sub` is its user ID, so observers attribute the call to that user.
    expect(callerOf(request)).toEqual({ id: 'alice', type: 'user' })
  })

  it.each(['JWT', ''])(
    'rejects a session JWT with typ %j even with matching issuer and audience',
    async (typ) => {
      const request = event()
      expect(await validate(setup(), await sign({}, typ), request)).toBe(false)
      expect(request.context.oauth).toBeUndefined()
    },
  )

  it.each([
    { azp: undefined },
    { azp: '' },
    { azp: 123 },
    { sub: undefined },
    { sub: '' },
    { sub: 123 },
    { aud: 'https://other.example.com/mcp' },
    { aud: undefined },
    { iss: 'https://other.example.com/api/auth' },
    { iss: undefined },
    { exp: 1 },
    { exp: undefined },
    { exp: 'tomorrow' },
    { nbf: 9_999_999_999 },
  ])('rejects invalid access-token claims %j', async (claims) => {
    const request = event()
    expect(await validate(setup(), await sign(claims), request)).toBe(false)
    expect(request.context.oauth).toBeUndefined()
  })

  it.each([
    { jkt: 'proof-key-thumbprint' },
    { 'x5t#S256': 'certificate-thumbprint' },
    {},
    null,
    'invalid-confirmation',
  ])('rejects proof-bound or malformed confirmation claims %j', async (cnf) => {
    const request = event()
    expect(await validate(setup(), await sign({ cnf }), request)).toBe(false)
    expect(request.context.oauth).toBeUndefined()
  })

  it('rejects an opaque Better Auth session token without consulting a session database', async () => {
    const request = event()
    expect(await validate(setup(), 'opaque-session-token', request)).toBe(false)
    expect(request.context.oauth).toBeUndefined()
  })

  it('rejects a token signed by a different key', async () => {
    const { privateKey } = await generateKeyPair('ES256')
    const forged = await new SignJWT({ azp: 'mcp-client' })
      .setIssuer(ISSUER)
      .setAudience(RESOURCE)
      .setSubject('mallory')
      .setExpirationTime('5m')
      .setProtectedHeader({ alg: 'ES256', kid: 'better-auth-test', typ: 'at+jwt' })
      .sign(privateKey)
    const request = event()
    expect(await validate(setup(), forged, request)).toBe(false)
    expect(request.context.oauth).toBeUndefined()
  })

  it('keeps identities isolated across concurrent requests', async () => {
    const options = setup()
    const alice = event()
    const bob = event()
    const rejected = event()
    expect(
      await Promise.all([
        validate(options, await sign({ sub: 'alice' }), alice),
        validate(options, await sign({ sub: 'bob' }), bob),
        validate(
          options,
          await sign({ sub: 'mallory', aud: 'https://other.example.com' }),
          rejected,
        ),
      ]),
    ).toEqual([true, true, false])
    expect(alice.context.oauth?.sub).toBe('alice')
    expect(bob.context.oauth?.sub).toBe('bob')
    expect(rejected.context.oauth).toBeUndefined()
    expect(alice.context.oauth).not.toBe(bob.context.oauth)
  })

  it('clears stale claims when subsequent verification fails', async () => {
    const options = setup()
    const request = event()
    expect(await validate(options, await sign(), request)).toBe(true)
    expect(await validate(options, await sign({ cnf: { jkt: 'proof-key' } }), request)).toBe(false)
    expect(request.context.oauth).toBeUndefined()
    expect(callerOf(request)).toBeUndefined()
  })

  it('answers 503 when the key set cannot be read, without exposing an identity', async () => {
    const options = createMcpOAuth(
      betterAuth({ resource: RESOURCE, issuer: ISSUER, jwks: `${jwks}/unavailable` }),
    )
    const request = event()
    request.context.oauth = { sub: 'stale-user' }
    await expect(validate(options, await sign(), request)).rejects.toMatchObject({ status: 503 })
    expect(request.context.oauth).toBeUndefined()
  })

  it.each(['resource', 'issuer', 'jwks'])('rejects insecure %s configuration', (field) => {
    expect(() =>
      createMcpOAuth(
        betterAuth({
          resource: RESOURCE,
          issuer: ISSUER,
          jwks,
          [field]: 'http://public.example.com',
        }),
      ),
    ).toThrow(/must be HTTPS/)
  })
})
