import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  createMcpHandler,
  createMcpOAuth,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
} from '../src/runtime/index.ts'
import { clerkAnalytics, clerkFeedback } from '../src/runtime/clerk.ts'
import { feedback } from '../src/runtime/feedback.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import { mcpRequest } from './helpers/request.ts'
import type { McpHandlerOptions } from '../src/runtime/index.ts'
import type { McpClerkAnalyticsOptions } from '../src/runtime/clerk.ts'

const SECRET = 'sk_test_secret'
const USER = `user_${'a'.repeat(27)}`
const ORG = `org_${'b'.repeat(27)}`
const TRACE = '0af7651916cd43dd8448eb211c80319c'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const tools = [
  defineMcpTool({
    name: 'lookup',
    inputSchema: z.object({ id: z.string() }),
    handler: ({ id }) => ({ id }),
  }),
  defineMcpTool({
    name: 'charge',
    handler: () => {
      throw new TypeError('Card declined for ada@example.com')
    },
  }),
  defineMcpTool({
    name: 'stock',
    handler: () => ({
      content: [{ type: 'text', text: 'Out of stock' }],
      isError: true,
      _meta: { 'clerk.com/error_code': 'out_of_stock' },
    }),
  }),
]

interface Sent {
  url: string
  authorization: string | null
  body: { sdk?: unknown; events?: Record<string, unknown>[]; [key: string]: unknown }
}

function stubClerk(status = 200) {
  const sent: Sent[] = []
  const fetch = vi.fn<(input: URL | string, init: RequestInit) => Promise<Response>>(
    async (input, init) => {
      sent.push({
        url: String(input),
        authorization: new Headers(init.headers).get('authorization'),
        body: JSON.parse(String(init.body)),
      })
      return new Response(JSON.stringify({ accepted: 1 }), { status })
    },
  )
  vi.stubGlobal('fetch', fetch)
  const events = () =>
    sent
      .filter((entry) => entry.url.endsWith('/v1/mcp_events'))
      .flatMap((entry) => entry.body.events!)
  return { sent, fetch, events }
}

function serve(options: McpHandlerOptions = {}, observer: McpClerkAnalyticsOptions = {}) {
  return createMcpHandler({
    name: 'orders',
    version: '1.4.0',
    tools,
    ...options,
    observers: [clerkAnalytics({ secretKey: SECRET, ...observer })],
  })
}

const clerkUser = createMcpOAuth({
  resource: 'http://localhost/mcp',
  issuer: ['https://clerk.example.com'],
  subjectIsUserId: true,
  verify: (token, event) => {
    event.context.oauth = {
      sub: USER,
      client_id: 'client_abc',
      jti: 'oat_123',
      org_id: ORG,
      email: 'ada@example.com',
    }
    return token === 'good-token'
  },
})

describe('clerkAnalytics()', () => {
  it('needs a secret key and a safe API origin', () => {
    vi.stubEnv('CLERK_SECRET_KEY', '')
    expect(() => clerkAnalytics()).toThrow(
      expect.objectContaining({ id: 'mcp.INVALID_CLERK_CONFIG' }),
    )
    expect(() => clerkAnalytics({ secretKey: SECRET, apiUrl: 'http://clerk.example.com' })).toThrow(
      /HTTPS/,
    )
    expect(() =>
      clerkAnalytics({ secretKey: SECRET, apiUrl: 'http://localhost:3000' }),
    ).not.toThrow()
    vi.stubEnv('CLERK_SECRET_KEY', SECRET)
    expect(clerkAnalytics().name).toBe('clerk')
  })

  it('sends tool calls with their outcome and error code, never arguments or messages', async () => {
    const { sent, events } = stubClerk()
    await using client = await createMcpTestClient(serve())

    await client.callTool({ name: 'lookup', arguments: { id: 'o_secret' } })
    await client.callTool({ name: 'charge', arguments: {} })
    await client.callTool({ name: 'stock', arguments: {} })

    await vi.waitFor(() =>
      expect(events().filter((event) => event.type === 'tool_call')).toHaveLength(3),
    )
    expect(sent[0]).toMatchObject({
      url: 'https://api.clerk.com/v1/mcp_events',
      authorization: `Bearer ${SECRET}`,
      body: { sdk: { name: 'nitro-mcp-toolkit' } },
    })
    const calls = events().filter((event) => event.type === 'tool_call')
    expect(
      calls.map(({ tool_name, status, error_code }) => ({ tool_name, status, error_code })),
    ).toEqual([
      { tool_name: 'lookup', status: 'success', error_code: undefined },
      { tool_name: 'charge', status: 'error', error_code: 'thrown:TypeError' },
      { tool_name: 'stock', status: 'error', error_code: 'out_of_stock' },
    ])
    for (const call of calls) {
      expect(call).toMatchObject({ server_name: 'orders', traceIdSource: 'generated' })
      expect(call.traceId).toMatch(/^[\da-f]{32}$/)
      expect(call.duration_ms).toEqual(expect.any(Number))
      expect(call).not.toHaveProperty('user_id')
    }
    expect(JSON.stringify(sent)).not.toMatch(/o_secret|ada@example\.com|Card declined/)
  })

  it("uses the client's traceparent as the trace ID", async () => {
    const { events } = stubClerk()
    const handler = serve()

    await handler.fetch(
      mcpRequest(
        'tools/call',
        { name: 'lookup', arguments: { id: 'o_1' } },
        {
          meta: { traceparent: `00-${TRACE}-b7ad6b7169203331-01` },
        },
      ),
    )

    await vi.waitFor(() => expect(events()).toHaveLength(1))
    expect(events()[0]).toMatchObject({
      type: 'tool_call',
      traceId: TRACE,
      traceIdSource: 'caller',
    })
  })

  it('attributes calls to the Clerk user, client, token and organization', async () => {
    const { events } = stubClerk()
    await using client = await createMcpTestClient(serve({ oauth: clerkUser }), {
      headers: { authorization: 'Bearer good-token' },
    })

    await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })

    await vi.waitFor(() =>
      expect(events().find((event) => event.type === 'tool_call')).toBeDefined(),
    )
    expect(events().find((event) => event.type === 'tool_call')).toMatchObject({
      user_id: USER,
      client_id: 'client_abc',
      oauth_access_token_id: 'oat_123',
      org_id: ORG,
    })
    expect(JSON.stringify(events())).not.toContain('ada@example.com')
  })

  it('sends no identity with identity off', async () => {
    const { events } = stubClerk()
    await using client = await createMcpTestClient(
      serve({ oauth: clerkUser }, { identity: false }),
      {
        headers: { authorization: 'Bearer good-token' },
      },
    )

    await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })

    await vi.waitFor(() =>
      expect(events().find((event) => event.type === 'tool_call')).toBeDefined(),
    )
    for (const event of events()) expect(event).not.toHaveProperty('user_id')
  })

  it('reports connections, lists, resource reads by scheme and prompt gets', async () => {
    const { events } = stubClerk()
    await using client = await createMcpTestClient(
      serve({
        resources: [
          defineMcpResource({ name: 'readme', uri: 'docs://readme', handler: () => 'hello' }),
        ],
        prompts: [defineMcpPrompt({ name: 'review', handler: () => 'Review it' })],
      }),
      { era: 'legacy' },
    )

    await client.listTools()
    await client.readResource({ uri: 'docs://readme' })
    await client.getPrompt({ name: 'review' })

    await vi.waitFor(() =>
      expect(events().map((event) => event.type)).toEqual(
        expect.arrayContaining([
          'client_initialized',
          'list_request',
          'resource_read',
          'prompt_get',
        ]),
      ),
    )
    const of = (type: string) => events().find((event) => event.type === type)
    expect(of('client_initialized')).toMatchObject({
      client_name: 'nitro-mcp-toolkit-test-client',
      client_version: '0.0.0',
      protocol_version: '2025-11-25',
    })
    expect(of('list_request')).toMatchObject({ method: 'tools/list', item_count: 3 })
    expect(of('resource_read')).toMatchObject({
      resource_name: 'readme',
      resource_uri_scheme: 'docs',
      status: 'success',
    })
    expect(of('resource_read')).not.toHaveProperty('resource_uri')
    expect(JSON.stringify(events())).not.toContain('docs://readme')
    expect(of('prompt_get')).toMatchObject({
      prompt_name: 'review',
      message_count: 1,
      status: 'success',
    })
  })

  it.each([
    ['no token', {}, 'missing_token'],
    ['a rejected token', { authorization: 'Bearer bad-token' }, 'invalid_token'],
  ])('reports a request with %s as an auth failure', async (_, headers, reason) => {
    const { events } = stubClerk()
    const handler = serve({ oauth: clerkUser })

    const response = await handler.fetch(
      mcpRequest('tools/call', { name: 'lookup', arguments: { id: 'o_1' } }, { headers }),
    )

    expect(response.status).toBe(401)
    await vi.waitFor(() => expect(events()).toHaveLength(1))
    expect(events()[0]).toMatchObject({
      type: 'auth_failure',
      reason,
      http_status: 401,
      method: 'tools/call',
      tool_name: 'lookup',
    })
    expect(events()[0]).not.toHaveProperty('user_id')
  })

  it('stores feedback reports on the Clerk instance', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { sent } = stubClerk()
    await using client = await createMcpTestClient(serve({ feedback: feedback() }))

    await client.callTool({
      name: 'send-feedback',
      arguments: {
        kind: 'missing',
        summary: 'No tool to cancel several orders.',
        details: 'Called cancel-order 12 times for ada@example.com.',
        impact: 'worked_around',
      },
    })

    await vi.waitFor(() =>
      expect(sent.find((entry) => entry.url.endsWith('/v1/feedback'))).toBeDefined(),
    )
    expect(sent.find((entry) => entry.url.endsWith('/v1/feedback'))!.body).toMatchObject({
      kind: 'missing',
      task: 'No tool to cancel several orders.',
      description:
        'No tool to cancel several orders.\n\nCalled cancel-order 12 times for [REDACTED_EMAIL].',
      impact: 'worked_around',
      source: { type: 'mcp', name: 'orders' },
      reporter: { type: 'agent', name: 'nitro-mcp-toolkit-test-client' },
    })
  })

  it('sends the events of requests that end together in one batch', async () => {
    const { sent, events } = stubClerk()
    const handler = serve()

    await Promise.all(
      ['o_1', 'o_2', 'o_3'].map((id) =>
        handler.fetch(mcpRequest('tools/call', { name: 'lookup', arguments: { id } })),
      ),
    )

    await vi.waitFor(() => expect(events()).toHaveLength(3))
    expect(sent).toHaveLength(1)
  })

  it('sends feedback to Clerk on its own with clerkFeedback(), and once beside clerkAnalytics()', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const report = {
      kind: 'broken',
      summary: 'lookup returns stale orders.',
      task: 'Check an order',
    }
    const feedbackPosts = (sent: Sent[]) =>
      sent.filter((entry) => entry.url.endsWith('/v1/feedback'))

    const alone = stubClerk()
    const send = clerkFeedback({ secretKey: SECRET })
    await using onlyFeedback = await createMcpTestClient(
      createMcpHandler({ name: 'orders', tools, feedback: feedback({ send }) }),
    )
    await onlyFeedback.callTool({ name: 'send-feedback', arguments: report })
    expect(feedbackPosts(alone.sent)).toHaveLength(1)
    expect(alone.events()).toEqual([])
    expect(feedbackPosts(alone.sent)[0]!.body).toMatchObject({
      kind: 'broken',
      task: 'Check an order',
    })

    const both = stubClerk()
    await using client = await createMcpTestClient(serve({ feedback: feedback({ send }) }))
    await client.callTool({ name: 'send-feedback', arguments: report })
    await vi.waitFor(() => expect(feedbackPosts(both.sent)).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(feedbackPosts(both.sent)).toHaveLength(1)
  })

  it('warns once when Clerk skips events', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn<() => Promise<Response>>(
        async () => new Response(JSON.stringify({ accepted: 0, skipped: 1 }), { status: 202 }),
      ),
    )
    const handler = serve()

    for (let call = 0; call < 2; call++)
      await handler.fetch(mcpRequest('tools/call', { name: 'lookup', arguments: { id: 'o_1' } }))

    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]![0])).toMatch(/skipped 1 MCP events/)
  })

  it('pauses after Clerk refuses events, and warns once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { fetch } = stubClerk(403)
    const handler = serve()
    const call = () =>
      handler.fetch(mcpRequest('tools/call', { name: 'lookup', arguments: { id: 'o_1' } }))

    await call()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    await call()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]![0])).toMatch(/403.*MCP analytics may not be enabled/)
    expect(String(warn.mock.calls[0]![0])).not.toContain(SECRET)
  })
})
