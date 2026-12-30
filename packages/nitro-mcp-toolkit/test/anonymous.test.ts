import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  createMcpHandler,
  createMcpOAuth,
  defineMcpEvent,
  defineMcpObserver,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
  EVENTS_EXTENSION,
} from '../src/runtime/index.ts'
import { feedback } from '../src/runtime/feedback.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import { mcpRequest } from './helpers/request.ts'
import type { McpAuthDecision, McpFeedbackReport, McpHandlerOptions } from '../src/runtime/index.ts'

const resource = 'https://example.com/mcp'
const metadata = 'https://example.com/.well-known/oauth-protected-resource/mcp'

/** Without a JWKS: a token is valid when it starts with `user:`, and the rest is its scope. */
const oauth = createMcpOAuth({
  resource,
  issuer: ['https://auth.example.com'],
  verify: (token, event) => {
    if (!token.startsWith('user:')) return false
    event.context.oauth = { sub: 'user_1', scope: token.slice('user:'.length) }
    return true
  },
})

const callers: (string | undefined)[] = []
const searchDocs = defineMcpTool({
  name: 'search-docs',
  public: true,
  handler: (event) => {
    callers.push(event.context.oauth?.sub)
    return 'results'
  },
})
let created = 0
const createDoc = defineMcpTool({
  name: 'create-doc',
  scopes: ['docs:write'],
  handler: () => {
    created++
    return 'created'
  },
})
const profile = defineMcpTool({ name: 'profile', handler: () => 'me' })
const changelog = defineMcpResource({
  name: 'changelog',
  uri: 'docs://changelog',
  public: true,
  handler: () => 'Changelog',
})
const billing = defineMcpResource({ name: 'billing', uri: 'docs://billing', handler: () => 'Bill' })
const notes = defineMcpResource({
  name: 'notes',
  uriTemplate: 'notes://{id}',
  list: () => [{ uri: 'notes://1', name: 'Note 1' }],
  handler: () => 'Note',
})
const review = defineMcpPrompt({ name: 'review', handler: () => 'Review this.' })

function serve(options: Partial<McpHandlerOptions> = {}) {
  return createMcpHandler({
    name: 'test',
    version: '1.0.0',
    oauth,
    anonymous: true,
    tools: [searchDocs, createDoc, profile],
    resources: [changelog, billing, notes],
    prompts: [review],
    ...options,
  })
}

const challengeOf = (result: { _meta?: Record<string, unknown> }) =>
  (result._meta?.['mcp/www_authenticate'] as string[] | undefined)?.[0]

describe('an OAuth endpoint with anonymous', () => {
  it('refuses public definitions, or anonymous, it cannot honour', () => {
    expect(() => createMcpHandler({ anonymous: true, tools: [searchDocs] })).toThrow(
      /MCP anonymous requires OAuth/,
    )
    expect(() => createMcpHandler({ oauth, tools: [searchDocs, createDoc] })).toThrow(
      /tool "search-docs" is public, but the endpoint does not set `anonymous`/,
    )
    const both = defineMcpTool({ name: 'both', public: true, scopes: ['a'], handler: () => '' })
    expect(() => serve({ tools: [both] })).toThrow(/tool "both" is public but also declares scopes/)
  })

  it.each(['modern', 'legacy'] as const)(
    'lists every tool to a %s caller without a token, each with its securitySchemes',
    async (era) => {
      await using client = await createMcpTestClient(serve(), { era })
      const { tools } = await client.listTools()
      expect(
        Object.fromEntries(tools.map((tool) => [tool.name, tool._meta?.securitySchemes])),
      ).toEqual({
        'search-docs': [{ type: 'noauth' }, { type: 'oauth2' }],
        'create-doc': [{ type: 'oauth2', scopes: ['docs:write'] }],
        profile: [{ type: 'oauth2' }],
      })
    },
  )

  it('runs a public tool for a caller without a token, and for a signed-in one', async () => {
    callers.length = 0
    const handler = serve()
    await using anonymous = await createMcpTestClient(handler)
    await using signedIn = await createMcpTestClient(handler, {
      headers: { authorization: 'Bearer user:openid' },
    })
    expect((await anonymous.callTool({ name: 'search-docs' })).isError).toBeFalsy()
    expect((await signedIn.callTool({ name: 'search-docs' })).isError).toBeFalsy()
    expect(callers).toEqual([undefined, 'user_1'])
  })

  it.each(['modern', 'legacy'] as const)(
    'asks a %s caller without a token to sign in for a private tool, without running it',
    async (era) => {
      const before = created
      await using client = await createMcpTestClient(serve(), { era })
      const result = await client.callTool({ name: 'create-doc' })
      expect(result.isError).toBe(true)
      expect(result.content).toEqual([{ type: 'text', text: 'Sign in to call create-doc.' }])
      expect(challengeOf(result)).toBe(
        `Bearer resource_metadata="${metadata}", error="insufficient_scope", error_description="Sign in to call create-doc.", scope="docs:write"`,
      )
      // A private tool declaring no scopes asks for the endpoint's own.
      expect(challengeOf(await client.callTool({ name: 'profile' }))).toContain(
        'scope="docs:write"',
      )
      expect(created).toBe(before)
    },
  )

  it('asks a signed-in caller lacking a scope to sign in again, and runs the tool once it has it', async () => {
    const handler = serve()
    await using without = await createMcpTestClient(handler, {
      headers: { authorization: 'Bearer user:openid' },
    })
    const refused = await without.callTool({ name: 'create-doc' })
    expect(refused.isError).toBe(true)
    expect(challengeOf(refused)).toBe(
      `Bearer resource_metadata="${metadata}", error="insufficient_scope", error_description="Sign in again and approve docs:write to call create-doc.", scope="openid docs:write"`,
    )
    await using withScope = await createMcpTestClient(handler, {
      headers: { authorization: 'Bearer user:docs:write' },
    })
    expect(await withScope.callTool({ name: 'create-doc' })).toMatchObject({
      content: [{ type: 'text', text: 'created' }],
    })
  })

  it('still refuses a presented token it cannot verify, and any other credential header', async () => {
    const handler = serve()
    const list = (headers: Record<string, string> = {}) =>
      handler.fetch(mcpRequest('tools/list', {}, { headers }))
    const refused = await list({ authorization: 'Bearer forged' })
    expect(refused.status).toBe(401)
    expect(refused.headers.get('www-authenticate')).toContain('error="invalid_token"')
    expect((await list({ authorization: 'Basic dXNlcjpwYXNz' })).status).toBe(401)
    expect((await list()).status).toBe(200)
    // An unknown `X-MCP-Tools` name is refused only once auth has run.
    expect((await list({ authorization: 'Bearer forged', 'x-mcp-tools': 'missing' })).status).toBe(
      401,
    )
    expect((await list({ 'x-mcp-tools': 'missing' })).status).toBe(400)
  })

  it('treats an API key header as a credential, never as anonymous', async () => {
    const handler = serve({
      oauth: createMcpOAuth({
        resource,
        issuer: ['https://auth.example.com'],
        verify: () => false,
        apiKeys: { verify: (key) => (key === 'good-key' ? { sub: 'key:1' } : null) },
      }),
    })
    const list = (headers: Record<string, string>) =>
      handler.fetch(mcpRequest('tools/list', {}, { headers }))
    expect((await list({ 'x-api-key': 'wrong-key' })).status).toBe(401)
    expect((await list({ 'x-api-key': 'good-key' })).status).toBe(200)
  })

  it('ignores claims middleware set on a caller without a token', async () => {
    const before = created
    const response = await serve().fetch(
      mcpRequest('tools/call', { name: 'create-doc', arguments: {} }),
      { oauth: { sub: 'spoofed', scope: 'docs:write' } },
    )
    const { result } = (await response.json()) as { result: { isError?: boolean } }
    expect(result.isError).toBe(true)
    expect(created).toBe(before)
  })

  it('answers 401 with the challenge when a caller without a token reads a private resource or prompt', async () => {
    const handler = serve()
    for (const request of [
      mcpRequest(
        'resources/read',
        { uri: 'docs://billing' },
        { headers: { 'mcp-name': 'docs://billing' } },
      ),
      // A progress token makes the engine stream; the refusal still comes first.
      mcpRequest('prompts/get', { name: 'review' }, { meta: { progressToken: 1 } }),
    ]) {
      const response = await handler.fetch(request)
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe(
        `Bearer realm="mcp", resource_metadata="${metadata}", scope="docs:write"`,
      )
      await expect(response.json()).resolves.toMatchObject({ error: { code: -32001 } })
    }
    const read = await handler.fetch(
      mcpRequest(
        'resources/read',
        { uri: 'docs://changelog' },
        { headers: { 'mcp-name': 'docs://changelog' } },
      ),
    )
    expect(read.status).toBe(200)
  })

  it('refuses a private resource to a legacy caller without a token with a JSON-RPC error', async () => {
    await using client = await createMcpTestClient(serve(), { era: 'legacy' })
    await expect(client.readResource({ uri: 'docs://billing' })).rejects.toMatchObject({
      code: -32001,
    })
    await expect(client.readResource({ uri: 'notes://1' })).rejects.toMatchObject({ code: -32001 })
    expect((await client.readResource({ uri: 'docs://changelog' })).contents).toHaveLength(1)
  })

  it('lists resources to a caller without a token, leaving out what private templates enumerate', async () => {
    const handler = serve()
    await using anonymous = await createMcpTestClient(handler)
    expect((await anonymous.listResources()).resources.map(({ uri }) => uri).sort()).toEqual([
      'docs://billing',
      'docs://changelog',
    ])
    await using signedIn = await createMcpTestClient(handler, {
      headers: { authorization: 'Bearer user:openid' },
    })
    expect((await signedIn.listResources()).resources.map(({ uri }) => uri)).toContain('notes://1')
  })

  it('reports a tool sign-in to observers as a refused scope', async () => {
    const decisions: McpAuthDecision[] = []
    const handler = serve({
      observers: [
        defineMcpObserver({ name: 'auth', auth: (decision) => void decisions.push(decision) }),
      ],
    })
    await using client = await createMcpTestClient(handler)
    await client.callTool({ name: 'create-doc' })
    expect(decisions).toEqual([
      expect.objectContaining({
        stage: 'scope',
        outcome: 'denied',
        subject: undefined,
        kind: 'tool',
        name: 'create-doc',
        missing: ['docs:write'],
      }),
    ])
  })

  it('serves a public event to anonymous poll and webhook callers while keeping private events signed-in', async () => {
    const publicEvent = defineMcpEvent({
      name: 'release.published',
      public: true,
      payloadSchema: z.object({ version: z.string() }),
      check: () => ({ events: [], cursor: '1' }),
    })
    const privateEvent = defineMcpEvent({
      name: 'audit.recorded',
      payloadSchema: z.object({ id: z.string() }),
      check: () => ({ events: [], cursor: '1' }),
    })
    const invalidEvent = defineMcpEvent({
      name: 'scoped.public',
      public: true,
      scopes: ['events:read'],
      payloadSchema: z.object({ id: z.string() }),
    })
    expect(() => createMcpHandler({ oauth, events: [publicEvent] })).toThrow(
      /event "release.published" is public, but the endpoint does not set `anonymous`/,
    )
    expect(() => serve({ events: [invalidEvent] })).toThrow(
      /event "scoped.public" is public but also declares scopes/,
    )

    const webhookFetch = async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { challenge?: string }
      return Response.json({ challenge: body.challenge })
    }
    const handler = serve({
      events: [publicEvent, privateEvent],
      eventsOptions: {
        webhook: {
          fetch: webhookFetch as typeof globalThis.fetch,
          principal: (event) => event.context.oauth?.sub ?? 'anonymous',
        },
      },
    })

    const eventRpc = (
      method: string,
      params: Record<string, unknown>,
      headers?: Record<string, string>,
    ) =>
      handler.fetch(
        mcpRequest(method, params, {
          headers,
          meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {
              extensions: { [EVENTS_EXTENSION]: {} },
            },
          },
        }),
      )

    const publicPoll = await eventRpc('events/poll', { name: 'release.published', cursor: null })
    expect(publicPoll.status).toBe(200)
    await expect(publicPoll.json()).resolves.toMatchObject({ result: { cursor: '1', events: [] } })

    const privatePoll = await eventRpc('events/poll', { name: 'audit.recorded', cursor: null })
    expect(privatePoll.status).toBe(401)
    await expect(privatePoll.json()).resolves.toMatchObject({ error: { code: -32001 } })

    const signedInPoll = await eventRpc(
      'events/poll',
      { name: 'audit.recorded', cursor: null },
      { authorization: 'Bearer user:openid' },
    )
    expect(signedInPoll.status).toBe(200)

    const secret = `whsec_${Buffer.alloc(32, 7).toString('base64')}`
    const publicSub = await eventRpc('events/subscribe', {
      name: 'release.published',
      delivery: { mode: 'webhook', url: 'https://hooks.example.com/public', secret },
    })
    expect(publicSub.status).toBe(200)

    const privateSub = await eventRpc('events/subscribe', {
      name: 'audit.recorded',
      delivery: { mode: 'webhook', url: 'https://hooks.example.com/private', secret },
    })
    expect(privateSub.status).toBe(401)
    await expect(privateSub.json()).resolves.toMatchObject({ error: { code: -32001 } })
  })

  it('serves feedback() anonymously only when marked public', async () => {
    const reports: McpFeedbackReport[] = []
    const observer = defineMcpObserver({
      name: 'capture',
      feedback: (report) => void reports.push(report),
    })

    const privateHandler = serve({ feedback: feedback(), observers: [observer] })
    await using privateClient = await createMcpTestClient(privateHandler)
    const refused = await privateClient.callTool({
      name: 'send-feedback',
      arguments: { kind: 'missing', summary: 'Need anonymous feedback' },
    })
    expect(refused.isError).toBe(true)
    expect(reports).toHaveLength(0)

    const publicHandler = serve({ feedback: feedback({ public: true }), observers: [observer] })
    await using publicClient = await createMcpTestClient(publicHandler)
    const accepted = await publicClient.callTool({
      name: 'send-feedback',
      arguments: { kind: 'missing', summary: 'Need anonymous feedback' },
    })
    expect(accepted.isError).toBeFalsy()
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({ kind: 'missing', summary: 'Need anonymous feedback' })
  })
})

describe('an OAuth endpoint without anonymous', () => {
  it('still answers 401 to a caller without a token, and advertises no securitySchemes', async () => {
    const handler = createMcpHandler({ name: 'test', version: '1.0.0', oauth, tools: [createDoc] })
    expect((await handler.fetch(mcpRequest('tools/list'))).status).toBe(401)
    await using client = await createMcpTestClient(handler, {
      headers: { authorization: 'Bearer user:openid' },
    })
    const [tool] = (await client.listTools()).tools
    expect(tool?._meta?.securitySchemes).toBeUndefined()
    await expect(client.callTool({ name: 'create-doc' })).rejects.toThrow(/Insufficient scope/)
  })
})
