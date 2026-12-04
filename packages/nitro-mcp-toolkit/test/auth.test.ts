import { describe, expect, it } from 'vitest'
import {
  MODERN_PROTOCOL_VERSION,
  createMcpHandler,
  defineMcpAuth,
  defineMcpTool,
} from '../src/runtime/index.ts'
import { createMcpTestClient, textOf } from '../src/testing/index.ts'
import type { McpAuthOptions } from '../src/runtime/index.ts'

/** A request the handler sees directly, bypassing the SDK client. */
function request(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  })
}

/** A real SDK client, so the happy path is proven end to end, not just per-response. */
function withHeader(auth: McpAuthOptions, header?: string, value?: string) {
  const handler = createMcpHandler({
    auth,
    tools: [defineMcpTool({ name: 'ping', handler: () => 'pong' })],
  })

  return createMcpTestClient(handler, header && value ? { headers: { [header]: value } } : {})
}

describe('auth config', () => {
  it('throws building a handler with neither tokens nor validate', () => {
    expect(() => createMcpHandler({ auth: {} })).toThrow(
      /Auth requires at least one token or validate callback/,
    )
  })

  it('throws on an invalid header name', () => {
    expect(() => createMcpHandler({ auth: { tokens: ['x'], header: 'not a header' } })).toThrow(
      /Invalid auth header name/,
    )
  })

  it('throws when resourceMetadataUrl excludes the bearer scheme', () => {
    expect(() =>
      createMcpHandler({
        auth: {
          tokens: ['x'],
          schemes: ['api-key'],
          resourceMetadataUrl: 'https://example.com/meta',
        },
      }),
    ).toThrow(/requires the bearer scheme/)
  })

  it('throws on a resourceMetadataUrl that is not absolute', () => {
    expect(() =>
      createMcpHandler({ auth: { tokens: ['x'], resourceMetadataUrl: '/meta' } }),
    ).toThrow(/Invalid auth resourceMetadataUrl/)
  })

  it('throws on a resourceMetadataUrl that cannot sit in a quoted parameter', () => {
    expect(() =>
      createMcpHandler({
        auth: { tokens: ['x'], resourceMetadataUrl: 'https://example.com/meta"oops' },
      }),
    ).toThrow(/Invalid auth resourceMetadataUrl/)
  })
})

describe('a bearer/api-key gate', () => {
  it('refuses a request with no credential', async () => {
    const handler = createMcpHandler({ auth: { tokens: ['secret'] } })
    const response = await handler.fetch(request())

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe(
      'Bearer realm="mcp", ApiKey realm="mcp", header="x-api-key"',
    )
  })

  it('refuses a bearer token that is not on the list', async () => {
    const handler = createMcpHandler({ auth: { tokens: ['secret'] } })
    const response = await handler.fetch(request({ authorization: 'Bearer wrong' }))

    expect(response.status).toBe(401)
  })

  it('answers a refusal with a JSON-RPC error a client can branch on', async () => {
    const handler = createMcpHandler({ auth: { tokens: ['secret'] } })
    const response = await handler.fetch(request())

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32000,
        message: 'Unauthorized',
        data: { code: 'unauthorized', fix: 'Send a valid credential.' },
      },
    })
  })

  it('accepts a listed bearer token', async () => {
    await using client = await withHeader({ tokens: ['secret'] }, 'authorization', 'Bearer secret')

    await expect(client.callTool({ name: 'ping' })).resolves.toBeDefined()
  })

  it('accepts a listed api-key by default header', async () => {
    await using client = await withHeader({ tokens: ['secret'] }, 'x-api-key', 'secret')

    await expect(client.callTool({ name: 'ping' })).resolves.toBeDefined()
  })

  it('reads an api-key from a custom header', async () => {
    const auth = { tokens: ['secret'], header: 'x-mcp-token' }

    await using client = await withHeader(auth, 'x-mcp-token', 'secret')
    await expect(client.callTool({ name: 'ping' })).resolves.toBeDefined()

    await expect(withHeader(auth, 'x-api-key', 'secret')).rejects.toThrow()
  })

  it('restricts to the schemes listed', async () => {
    const auth = { tokens: ['secret'], schemes: ['bearer' as const] }

    await expect(withHeader(auth, 'x-api-key', 'secret')).rejects.toThrow()
  })

  it('trims surrounding whitespace before comparing', async () => {
    await using client = await withHeader(
      { tokens: ['secret'] },
      'authorization',
      'Bearer  secret  ',
    )

    await expect(client.callTool({ name: 'ping' })).resolves.toBeDefined()
  })

  it('carries resourceMetadataUrl on the Bearer challenge', async () => {
    const url = 'https://example.com/.well-known/oauth-protected-resource'
    const handler = createMcpHandler({
      auth: { tokens: ['secret'], resourceMetadataUrl: url },
    })
    const response = await handler.fetch(request())

    expect(response.headers.get('www-authenticate')).toBe(
      `Bearer realm="mcp", resource_metadata="${url}", ApiKey realm="mcp", header="x-api-key"`,
    )
  })

  it('gates GET and DELETE the same way as POST', async () => {
    const handler = createMcpHandler({ auth: { tokens: ['secret'] } })

    for (const method of ['GET', 'DELETE'] as const) {
      const response = await handler.fetch(new Request('http://localhost/mcp', { method }))
      expect(response.status).toBe(401)
    }
  })

  it('advertises only the schemes that are enabled', async () => {
    const handler = createMcpHandler({
      auth: { tokens: ['secret'], schemes: ['bearer'] },
    })
    const response = await handler.fetch(request())

    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="mcp"')
  })
})

describe('a custom validate callback', () => {
  it('runs for every credential, and the handler can read what validate stashed', async () => {
    const seen: unknown[] = []
    const handler = createMcpHandler({
      auth: {
        validate: (credential, event) => {
          seen.push(credential)
          event.context.tenant = 'acme'
          return credential.token === 'good'
        },
      },
      tools: [
        defineMcpTool({
          name: 'who',
          handler: (event) => {
            const tenant = event.context.tenant
            return typeof tenant === 'string' ? tenant : ''
          },
        }),
      ],
    })

    await using client = await createMcpTestClient(handler, {
      headers: { authorization: 'Bearer good' },
    })

    const result = await client.callTool({ name: 'who' })
    expect(result.content).toEqual([{ type: 'text', text: 'acme' }])
    expect(seen).toContainEqual({ scheme: 'bearer', token: 'good' })
  })

  it('refuses when it returns false', async () => {
    const auth: McpAuthOptions = { validate: () => false }

    await expect(withHeader(auth, 'authorization', 'Bearer anything')).rejects.toThrow()
  })

  it('falls through to validate when the token is not on the list', async () => {
    const auth: McpAuthOptions = {
      tokens: ['static'],
      validate: (credential) => credential.token === 'dynamic',
    }

    await using client = await withHeader(auth, 'authorization', 'Bearer dynamic')
    await expect(client.callTool({ name: 'ping' })).resolves.toBeDefined()
  })
})

it.each([undefined, null, false, () => true])('refuses an invalid auth export %s', (value) => {
  expect(() => Reflect.apply(defineMcpAuth, undefined, [value])).toThrow(
    'default-export authentication options',
  )
})

describe.each(['modern', 'legacy'] as const)('runtime auth (%s)', (era) => {
  it('reads the current credentials on every request', async () => {
    let expected = 'first-token'
    const auth = defineMcpAuth({
      schemes: ['bearer'],
      validate: ({ token }) => token === expected,
    })
    const handler = createMcpHandler({
      auth,
      tools: [defineMcpTool({ name: 'private', handler: () => 'private result' })],
    })

    await using client = await createMcpTestClient(handler, {
      era,
      headers: { authorization: 'Bearer first-token' },
    })
    expect(textOf(await client.callTool({ name: 'private' }))).toBe('private result')
    expected = 'replacement-token'
    await expect(client.callTool({ name: 'private' })).rejects.toThrow(/401|Unauthorized/)
  })

  it('passes the request context to authentication', async () => {
    const auth = defineMcpAuth({
      validate: ({ token }, event) => token === event.context.secret,
    })
    const handler = createMcpHandler({ auth })
    const hosted = {
      fetch: (request: Request) => handler.fetch(request, { secret: 'runtime-token' }),
    }
    await using client = await createMcpTestClient(hosted, {
      era,
      headers: { authorization: 'Bearer runtime-token' },
    })
    expect((await client.listTools()).tools).toEqual([])
  })
})

describe('identity from plain auth', () => {
  const envelope = 'io.modelcontextprotocol/'
  const call = (headers: Record<string, string>, name = 'whoami') =>
    new Request('https://example.com/mcp', {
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

  const authorized: string[] = []
  const handler = createMcpHandler({
    auth: {
      schemes: ['api-key'],
      tokens: ['static-secret'],
      validate: ({ token }) =>
        ({
          sk_reader: { sub: 'key:reader', org_id: 'acme', scope: 'read' },
          sk_writer: { sub: 'key:writer', org_id: 'acme', scope: 'read write' },
          sk_nosub: { sub: '' },
        })[token],
    },
    authorize: ({ sub, org_id }) => {
      authorized.push(`${sub}@${org_id}`)
      return sub !== 'key:writer' || ['read']
    },
    tools: [
      defineMcpTool({
        name: 'whoami',
        scopes: ['read'],
        handler: (event) => `${event.context.oauth?.sub} ${event.context.oauth?.scope}`,
      }),
      defineMcpTool({ name: 'write', scopes: ['write'], handler: () => 'written' }),
    ],
  })

  it('puts the claims validate returns on event.context.oauth and runs authorize on them', async () => {
    authorized.length = 0
    const response = await handler.fetch(call({ 'x-api-key': 'sk_reader' }))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('key:reader read')
    expect(authorized).toEqual(['key:reader@acme'])
  })

  it('applies scopes, narrowed by authorize, to plain auth claims', async () => {
    expect((await handler.fetch(call({ 'x-api-key': 'sk_reader' }, 'write'))).status).toBe(403)
    // The key carries `write`, but authorize allows only `read`.
    expect((await handler.fetch(call({ 'x-api-key': 'sk_writer' }, 'write'))).status).toBe(403)
  })

  it('refuses an unknown key and claims without a subject', async () => {
    expect((await handler.fetch(call({ 'x-api-key': 'sk_unknown' }))).status).toBe(401)
    expect((await handler.fetch(call({ 'x-api-key': 'sk_nosub' }))).status).toBe(401)
  })

  it('refuses a static token under authorize, since it names no caller', async () => {
    authorized.length = 0
    expect((await handler.fetch(call({ 'x-api-key': 'static-secret' }))).status).toBe(401)
    expect(authorized).toEqual([])
  })

  it('still requires some authentication for authorize', () => {
    expect(() => createMcpHandler({ auth: false, authorize: () => true })).toThrow(
      'requires `oauth` or `auth`',
    )
  })
})
