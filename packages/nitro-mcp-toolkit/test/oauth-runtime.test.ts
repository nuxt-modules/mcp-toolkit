import { H3Event } from 'h3'
import { describe, expect, it } from 'vitest'
import {
  MODERN_PROTOCOL_VERSION,
  createMcpHandler,
  createMcpOAuth,
  defineMcpObserver,
  defineMcpServer,
  defineMcpTool,
  mcpRefusal,
} from '../src/runtime/index.ts'
import type { McpCaller, McpRefusal } from '../src/runtime/index.ts'
import { onSdk } from './helpers/engine.ts'

const resource = 'https://example.com/mcp'
const request = (token?: string, version = '2026-07-28', tools?: string) =>
  new Request(resource, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': version,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(tools ? { 'x-mcp-tools': tools } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  })

const provider = {
  resource,
  issuer: ['https://auth.example.com'],
  verify: (
    token: string,
    event: Parameters<NonNullable<Parameters<typeof createMcpOAuth>[0]['verify']>>[1],
  ) => {
    if (!['member', 'outsider'].includes(token)) return false
    event.context.oauth = { sub: token, scope: 'read' }
    return true
  },
}

describe('runtime OAuth server configuration', () => {
  // h3-mcp serves a bare `ping` that names 2026-07-28 only in its header as a 2025
  // request; the SDK refuses it for the missing `_meta` envelope, as the spec asks.
  it.skipIf(onSdk)(
    'prepares discovery once and can be passed to a handler or normalized again',
    async () => {
      const config = defineMcpServer({ oauth: createMcpOAuth(provider) })
      expect(defineMcpServer(config).oauth).toBe(config.oauth)
      const handler = createMcpHandler(config)
      expect(await handler.oauth?.metadataHandler(new H3Event(request())).json()).toMatchObject({
        resource,
        authorization_servers: provider.issuer,
      })
      expect((await handler.fetch(request())).status).toBe(401)
      expect((await handler.fetch(request('member'))).status).toBe(200)
    },
  )

  it.each(onSdk ? ['2025-11-25'] : ['2025-11-25', '2026-07-28'])(
    'authorizes each authenticated request on %s',
    async (version) => {
      const identities: string[] = []
      let allowed = true
      const handler = createMcpHandler(
        defineMcpServer({
          oauth: createMcpOAuth(provider),
          authorize(identity, event) {
            identities.push(identity.sub)
            expect(event.context.oauth?.scope).toBe('read')
            return allowed && identity.sub === 'member'
          },
        }),
      )
      expect((await handler.fetch(request(undefined, version))).status).toBe(401)
      expect((await handler.fetch(request('invalid', version))).status).toBe(401)
      expect(identities).toEqual([])
      expect((await handler.fetch(request('member', version))).status).toBe(200)
      const denied = await handler.fetch(request('outsider', version))
      expect(denied.status).toBe(403)
      expect(denied.headers.has('www-authenticate')).toBe(false)
      allowed = false
      expect((await handler.fetch(request('member', version))).status).toBe(403)
      expect(identities).toEqual(['member', 'outsider', 'member'])
    },
  )

  it('runs authorization before revealing unknown tool names', async () => {
    const handler = createMcpHandler({
      ...defineMcpServer({
        oauth: createMcpOAuth(provider),
        authorize: (identity) => identity.sub === 'member',
      }),
      tools: [defineMcpTool({ name: 'known', handler: () => 'ok' })],
    })
    expect((await handler.fetch(request('outsider', undefined, 'secret'))).status).toBe(403)
    expect((await handler.fetch(request('member', undefined, 'secret'))).status).toBe(400)
  })

  it('does not trust middleware identity when a verifier returns no identity', async () => {
    const handler = createMcpHandler(
      defineMcpServer({
        oauth: createMcpOAuth({ ...provider, verify: () => true }),
        authorize: () => true,
      }),
    )
    expect((await handler.fetch(request('token'), { oauth: { sub: 'middleware' } })).status).toBe(
      401,
    )
  })

  it.skipIf(onSdk)('keeps concurrent request identities separate', async () => {
    const handler = createMcpHandler(
      defineMcpServer({
        oauth: createMcpOAuth(provider),
        authorize: async (identity) => {
          await Promise.resolve()
          return identity.sub === 'member'
        },
      }),
    )
    expect(
      await Promise.all(
        ['member', 'outsider', 'member'].map(
          async (token) => (await handler.fetch(request(token))).status,
        ),
      ),
    ).toEqual([200, 403, 200])
  })

  it('rejects conflicting auth and missing OAuth configuration', () => {
    expect(() => defineMcpServer({ oauth: createMcpOAuth(provider), auth: false })).toThrow(
      'cannot both',
    )
    expect(() => createMcpHandler({ authorize: () => true })).toThrow('requires `oauth` or `auth`')
    expect(() => createMcpHandler({ oauth: createMcpOAuth(provider), auth: false })).toThrow(
      'cannot both',
    )
  })

  it('refuses invalid or disabled OAuth instead of serving a public endpoint', () => {
    const prepared = createMcpOAuth(provider)
    for (const oauth of [
      null,
      false,
      {},
      { resource: 'https://api.example.com/mcp' },
      { ...prepared, auth: { ...prepared.auth, enabled: false } },
    ]) {
      for (const factory of [defineMcpServer, createMcpHandler]) {
        expect(() => Reflect.apply(factory, undefined, [{ oauth }])).toThrow(
          'or a provider adapter',
        )
      }
    }
  })

  it('leaves the resource of index options to mcp(), and requires it in a route file', () => {
    const oauth = { issuer: 'https://auth.example.com' }
    expect(defineMcpServer({ oauth }).oauth).toBe(oauth)
    expect(() => createMcpHandler({ oauth })).toThrow(/`resource` is required outside `mcp\(\)`/)
  })
})

describe('OAuth challenges and service tokens', () => {
  const envelope = 'io.modelcontextprotocol/'
  const call = (token: string | undefined, name: string) =>
    new Request(resource, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
        'mcp-method': 'tools/call',
        'mcp-name': name,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name,
          arguments: {},
          _meta: {
            [`${envelope}protocolVersion`]: MODERN_PROTOCOL_VERSION,
            [`${envelope}clientCapabilities`]: {},
          },
        },
      }),
    })

  let serviceToken: string | undefined = 'agent-secret'
  const handler = createMcpHandler({
    oauth: createMcpOAuth({
      ...provider,
      scopes: ['read', 'write'],
      serviceTokens: [{ token: () => serviceToken, claims: { sub: 'agent', scope: 'read write' } }],
    }),
    tools: [
      defineMcpTool({ name: 'read', scopes: ['read'], handler: () => 'read' }),
      defineMcpTool({
        name: 'write',
        scopes: ['write'],
        handler: (event) => event.context.oauth?.sub ?? 'anonymous',
      }),
    ],
  })

  it('names the advertised scopes in the 401 challenge', async () => {
    const response = await handler.fetch(call(undefined, 'read'))
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe(
      'Bearer realm="mcp", resource_metadata="https://example.com/.well-known/oauth-protected-resource/mcp", scope="read write"',
    )
  })

  it('answers a missing scope with an insufficient_scope challenge on the modern revision', async () => {
    const response = await handler.fetch(call('member', 'write'))
    expect(response.status).toBe(403)
    expect(response.headers.get('www-authenticate')).toBe(
      'Bearer error="insufficient_scope", scope="read write", resource_metadata="https://example.com/.well-known/oauth-protected-resource/mcp"',
    )
    expect((await handler.fetch(call('member', 'read'))).status).toBe(200)
  })

  it('leaves an authorize denial without a challenge', async () => {
    const denying = createMcpHandler({
      oauth: createMcpOAuth({ ...provider, scopes: ['read'] }),
      authorize: () => false,
    })
    const response = await denying.fetch(request('member'))
    expect(response.status).toBe(403)
    expect(response.headers.has('www-authenticate')).toBe(false)
  })

  it('accepts a service token with its fixed claims, read at request time', async () => {
    const response = await handler.fetch(call('agent-secret', 'write'))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('agent')
    expect((await handler.fetch(call('agent-secreT', 'write'))).status).toBe(401)
    serviceToken = ''
    expect((await handler.fetch(call('', 'write'))).status).toBe(401)
    expect((await handler.fetch(call('agent-secret', 'write'))).status).toBe(401)
    serviceToken = 'agent-secret'
  })

  it('refuses a service token entry without a subject', () => {
    expect(() =>
      createMcpOAuth({
        ...provider,
        serviceTokens: [{ token: 'x', claims: { sub: '' } }],
      }),
    ).toThrow(/claims\.sub/)
  })
})

describe('API keys beside OAuth', () => {
  const envelope = 'io.modelcontextprotocol/'
  const call = (headers: Record<string, string>, name = 'whoami') =>
    new Request(resource, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
        'mcp-method': 'tools/call',
        'mcp-name': name,
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name,
          arguments: {},
          _meta: {
            [`${envelope}protocolVersion`]: MODERN_PROTOCOL_VERSION,
            [`${envelope}clientCapabilities`]: {},
          },
        },
      }),
    })

  const keys: Record<string, { org: string; scope: string } | 'limited'> = {
    sk_reader: { org: 'acme', scope: 'read' },
    sk_writer: { org: 'acme', scope: 'read write' },
    sk_busy: 'limited',
  }
  const authorized: string[] = []
  const refusals: McpRefusal[] = []
  const handler = createMcpHandler({
    oauth: createMcpOAuth({
      ...provider,
      scopes: ['read', 'write'],
      apiKeys: {
        bearerPrefix: 'sk_',
        verify: (key) => {
          const row = keys[key]
          if (row === 'limited')
            throw mcpRefusal({
              status: 429,
              code: 'rate_limited',
              message: 'Too many requests for this key.',
              fix: 'Wait before calling again.',
              retryAfter: 30,
            })
          return row ? { sub: `key:${key}`, org_id: row.org, scope: row.scope } : null
        },
      },
    }),
    authorize: ({ sub, org_id }) => {
      authorized.push(`${sub}@${org_id ?? '-'}`)
      if (sub === 'outsider')
        throw mcpRefusal({ status: 403, code: 'org_suspended', message: 'Organization suspended.' })
      return true
    },
    onRefused: (refusal) => {
      refusals.push(refusal)
      return refusal.code === 'unauthorized' ? { message: 'Non autorisé' } : undefined
    },
    tools: [
      defineMcpTool({
        name: 'whoami',
        scopes: ['read'],
        handler: (event) => `${event.context.oauth?.sub} ${event.context.oauth?.org_id}`,
      }),
      defineMcpTool({ name: 'write', scopes: ['write'], handler: () => 'written' }),
    ],
  })

  it('resolves a key in x-api-key to the identity tools and authorize read', async () => {
    authorized.length = 0
    const response = await handler.fetch(call({ 'x-api-key': 'sk_reader' }))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('key:sk_reader acme')
    expect(authorized).toEqual(['key:sk_reader@acme'])
  })

  it('applies definition scopes to a key as to a token', async () => {
    expect((await handler.fetch(call({ 'x-api-key': 'sk_reader' }, 'write'))).status).toBe(403)
    expect((await handler.fetch(call({ 'x-api-key': 'sk_writer' }, 'write'))).status).toBe(200)
  })

  it('sends bearer tokens with the prefix to the key verifier and others to OAuth', async () => {
    const key = await handler.fetch(call({ authorization: 'Bearer sk_writer' }))
    expect(key.status).toBe(200)
    expect(await key.text()).toContain('key:sk_writer acme')
    const person = await handler.fetch(call({ authorization: 'Bearer member' }))
    expect(person.status).toBe(200)
    expect(await person.text()).toContain('member undefined')
    // A key header is always a key, never an OAuth access token.
    expect((await handler.fetch(call({ 'x-api-key': 'member' }))).status).toBe(401)
  })

  it('refuses an unknown key with both challenges and no invalid_token error', async () => {
    const response = await handler.fetch(call({ 'x-api-key': 'sk_revoked' }))
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe(
      'Bearer realm="mcp", resource_metadata="https://example.com/.well-known/oauth-protected-resource/mcp", scope="read write", ApiKey realm="mcp", header="x-api-key"',
    )
    expect(await response.json()).toMatchObject({
      error: {
        message: 'The API key was rejected.',
        data: { code: 'api_key_rejected', fix: 'Send a valid API key.' },
      },
    })
  })

  it('answers an mcpRefusal from the key verifier with its status, body and Retry-After', async () => {
    const response = await handler.fetch(call({ 'x-api-key': 'sk_busy' }))
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('30')
    expect(response.headers.has('www-authenticate')).toBe(false)
    expect(await response.json()).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32013,
        message: 'Too many requests for this key.',
        data: { code: 'rate_limited', fix: 'Wait before calling again.', retryAfter: 30 },
      },
    })
  })

  it('lets onRefused rewrite a refusal and reports the stage it came from', async () => {
    refusals.length = 0
    const missing = await handler.fetch(call({}))
    expect(missing.status).toBe(401)
    expect(missing.headers.get('www-authenticate')).toContain('Bearer realm="mcp"')
    expect(await missing.json()).toMatchObject({
      error: { message: 'Non autorisé', data: { code: 'unauthorized' } },
    })

    const suspended = await handler.fetch(call({ authorization: 'Bearer outsider' }))
    expect(suspended.status).toBe(403)
    expect(await suspended.json()).toMatchObject({
      error: { code: -32003, data: { code: 'org_suspended' } },
    })
    expect(refusals.map(({ stage, code, subject }) => [stage, code, subject])).toEqual([
      ['authenticate', 'unauthorized', undefined],
      ['authorize', 'org_suspended', 'outsider'],
    ])
  })

  it('gives an authorize denial a forbidden body', async () => {
    const denying = createMcpHandler({
      oauth: createMcpOAuth({ ...provider, scopes: ['read'] }),
      authorize: () => false,
    })
    const response = await denying.fetch(call({ authorization: 'Bearer member' }))
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({
      error: { code: -32003, message: 'Forbidden', data: { code: 'forbidden' } },
    })
  })

  it('refuses apiKeys without a verifier or with an empty prefix', () => {
    expect(() =>
      createMcpOAuth({ ...provider, apiKeys: { bearerPrefix: '', verify: () => null } }),
    ).toThrow(/bearerPrefix/)
    expect(() => mcpRefusal({ status: 500, code: 'x', message: 'x' })).toThrow(/4xx/)
  })
})

describe('caller attribution', () => {
  const envelope = 'io.modelcontextprotocol/'
  const call = (token: string) =>
    new Request(resource, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
        'mcp-method': 'tools/call',
        'mcp-name': 'whoami',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'whoami',
          arguments: {},
          _meta: {
            [`${envelope}protocolVersion`]: MODERN_PROTOCOL_VERSION,
            [`${envelope}clientCapabilities`]: {},
          },
        },
      }),
    })

  function serve(subjectIsUserId?: boolean) {
    const callers: (McpCaller | undefined)[] = []
    const handler = createMcpHandler({
      oauth: createMcpOAuth({
        ...provider,
        verify: (token, event) => {
          event.context.oauth = { sub: token.replace(/^user-/, ''), scope: 'read' }
          return token.startsWith('user-')
        },
        ...(subjectIsUserId === undefined ? {} : { subjectIsUserId }),
        serviceTokens: [{ token: 'svc-secret', claims: { sub: 'deploy-bot' } }],
        apiKeys: { bearerPrefix: 'sk_', verify: (key) => ({ sub: `key:${key}` }) },
      }),
      tools: [defineMcpTool({ name: 'whoami', handler: () => 'ok' })],
      observers: [
        defineMcpObserver({ name: 'record', operation: (op) => void callers.push(op.caller) }),
      ],
    })
    return { callers, fetch: (token: string) => handler.fetch(call(token)) }
  }

  it("attributes a call to the app's user only when the endpoint says sub is one", async () => {
    const marked = serve(true)
    expect((await marked.fetch('user-u_42')).status).toBe(200)
    const unmarked = serve()
    expect((await unmarked.fetch('user-u_42')).status).toBe(200)
    expect(marked.callers).toEqual([{ id: 'u_42', type: 'user' }])
    expect(unmarked.callers).toEqual([undefined])
  })

  it('never attributes a call to a subject shaped like an email', async () => {
    const { callers, fetch } = serve(true)
    expect((await fetch('user-ada@example.com')).status).toBe(200)
    expect(callers).toEqual([undefined])
  })

  it('marks service tokens and API keys as services, and forgets the caller between requests', async () => {
    const { callers, fetch } = serve(true)
    for (const token of ['svc-secret', 'sk_live', 'user-u_7', 'sk_live'])
      expect((await fetch(token)).status).toBe(200)
    expect(callers).toEqual([
      { id: 'deploy-bot', type: 'service' },
      { id: 'key:sk_live', type: 'service' },
      { id: 'u_7', type: 'user' },
      { id: 'key:sk_live', type: 'service' },
    ])
  })
})
