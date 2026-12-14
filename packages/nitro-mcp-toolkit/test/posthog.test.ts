import { createHash } from 'node:crypto'
import { createError } from 'h3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  createMcpHandler,
  createMcpOAuth,
  defineMcpObserver,
  defineMcpResource,
  defineMcpTool,
} from '../src/runtime/index.ts'
import { feedback } from '../src/runtime/feedback.ts'
import { posthog } from '../src/runtime/posthog.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import { onSdk } from './helpers/engine.ts'
import type { McpHandlerOptions } from '../src/runtime/index.ts'
import type { McpPostHogMessage, McpPostHogOptions } from '../src/runtime/posthog.ts'
import type { McpTestClientOptions } from '../src/testing/index.ts'

afterEach(() => vi.restoreAllMocks())

const tools = [
  defineMcpTool({
    name: 'lookup',
    description: 'Find an order',
    inputSchema: z.object({ id: z.string() }),
    handler: ({ id }) => ({ id }),
  }),
  defineMcpTool({
    name: 'charge',
    handler: () => {
      throw new Error('Card declined for ada@example.com')
    },
  }),
  defineMcpTool({
    name: 'stock',
    handler: () => ({ content: [{ type: 'text', text: 'Out of stock' }], isError: true }),
  }),
  defineMcpTool({
    name: 'refund',
    handler: () => {
      throw createError({ status: 403, message: 'Not your order' })
    },
  }),
  defineMcpTool({
    name: 'ship',
    handler: () => {
      throw createError({ status: 502, message: 'Carrier unreachable' })
    },
  }),
]

function fakeClient() {
  const captured: McpPostHogMessage[] = []
  const exceptions: {
    error: unknown
    options?: { distinctId?: string; properties?: Record<string, unknown> }
  }[] = []
  const flush = vi.fn(async () => {})
  return {
    captured,
    exceptions,
    flush,
    client: {
      capture: (message: McpPostHogMessage) => void captured.push(message),
      captureException: (error: unknown, options?: (typeof exceptions)[number]['options']) =>
        void exceptions.push({ error, options }),
      flush,
    },
  }
}

async function serve(
  options: McpHandlerOptions = {},
  observerOptions: McpPostHogOptions = {},
  clientOptions: McpTestClientOptions = {},
) {
  const fake = fakeClient()
  const sessions: (string | undefined)[] = []
  const handler = createMcpHandler({
    name: 'orders',
    version: '1.4.0',
    tools,
    ...options,
    observers: [
      posthog(fake.client, observerOptions),
      defineMcpObserver({
        name: 'sessions',
        operation: (info) => void sessions.push(info.sessionId),
      }),
    ],
  })
  const client = await createMcpTestClient(handler, {
    headers: { 'user-agent': 'claude-code/2.1.0 (cli)' },
    ...clientOptions,
  })
  return { ...fake, sessions, client }
}

/** Captures settle after the client has its answer. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 10))

const byEvent = (captured: McpPostHogMessage[], event: string) =>
  captured.filter((message) => message.event === event)

describe('posthog()', () => {
  it('sends one $mcp_tool_call with the properties MCP Analytics requires', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client, captured } = await serve({ intent: true })
    await using _client = client

    await client.callTool({
      name: 'lookup',
      arguments: { id: 'o_1', context: 'Checking a refund for ada@example.com' },
    })
    await settled()

    expect(captured).toHaveLength(1)
    const [call] = captured
    expect(call).toMatchObject({
      event: '$mcp_tool_call',
      timestamp: expect.any(Date),
      properties: {
        $mcp_source: 'posthog_mcp_analytics',
        $mcp_server_name: 'orders',
        $mcp_server_version: '1.4.0',
        $mcp_tool_name: 'lookup',
        $mcp_resource_name: 'lookup',
        $mcp_tool_description: 'Find an order',
        $mcp_is_error: false,
        $mcp_duration_ms: expect.any(Number),
        $mcp_intent: 'Checking a refund for [REDACTED_EMAIL]',
        $mcp_intent_source: 'context_parameter',
        $mcp_client_name: expect.any(String),
        $mcp_client_user_agent: 'claude-code/2.1.0 (cli)',
        $mcp_protocol_version: '2026-07-28',
        $mcp_session_source: 'generated',
        $process_person_profile: false,
      },
    })
    const sessionId = call!.properties.$session_id
    expect(sessionId).toMatch(/^ses_[\da-f]{32}$/)
    expect(call!.distinctId).toBe(sessionId)
    expect(call!.properties).not.toHaveProperty('$mcp_error_type')
    expect(JSON.stringify(call)).not.toContain('o_1')
  })

  it('labels each kind of failure, and sends a scrubbed $exception only for a thrown server error', async () => {
    const { client, captured, exceptions } = await serve()
    await using _client = client

    await client.callTool({ name: 'charge' })
    await client.callTool({ name: 'stock' })
    await client.callTool({ name: 'refund' })
    await client.callTool({ name: 'ship' })
    await settled()

    const calls = byEvent(captured, '$mcp_tool_call').map((call) => call.properties)
    expect(calls).toEqual([
      expect.objectContaining({
        $mcp_tool_name: 'charge',
        $mcp_is_error: true,
        $mcp_error_type: 'Error',
        $mcp_error_message: 'Card declined for [REDACTED_EMAIL]',
      }),
      expect.objectContaining({
        $mcp_tool_name: 'stock',
        $mcp_is_error: true,
        $mcp_error_type: 'Error',
        $mcp_error_message: 'Out of stock',
      }),
      expect.objectContaining({
        $mcp_tool_name: 'refund',
        $mcp_is_error: true,
        $mcp_error_type: 'permission',
        $mcp_error_status: 403,
      }),
      expect.objectContaining({
        $mcp_tool_name: 'ship',
        $mcp_is_error: true,
        $mcp_error_status: 502,
      }),
    ])

    // The 403 is the caller's mistake: it stays a failed call, not an exception.
    expect(exceptions.map(({ error }) => (error as Error).message)).toEqual([
      'Card declined for [REDACTED_EMAIL]',
      'Carrier unreachable',
    ])
    expect(exceptions[0]!.options).toMatchObject({
      distinctId: calls[0]!.$session_id,
      properties: {
        $session_id: calls[0]!.$session_id,
        $mcp_tool_name: 'charge',
        $mcp_server_name: 'orders',
        $process_person_profile: false,
      },
    })
    expect(exceptions[0]!.options!.properties).not.toHaveProperty('$mcp_error_message')
  })

  it('sends no $exception with exceptions off', async () => {
    const { client, captured, exceptions } = await serve({}, { exceptions: false })
    await using _client = client

    await client.callTool({ name: 'charge' })
    await settled()

    expect(byEvent(captured, '$mcp_tool_call')).toHaveLength(1)
    expect(exceptions).toEqual([])
  })

  it('attributes events to the identified person', async () => {
    const { client, captured } = await serve(
      {},
      {
        identify: (event) => ({
          distinctId: `user:${event.req.headers.get('x-user')}`,
          properties: { plan: 'pro' },
          groups: { organization: 'acme' },
        }),
      },
      { headers: { 'x-user': 'u_7' } },
    )
    await using _client = client

    await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })
    await settled()

    const [call] = captured
    expect(call).toMatchObject({
      distinctId: 'user:u_7',
      groups: { organization: 'acme' },
      properties: { $set: { plan: 'pro' } },
    })
    expect(call!.properties).not.toHaveProperty('$process_person_profile')
  })

  it.each([
    ['a user to their app user ID', 'user-u_42', 'u_42'],
    ['a service token to its session', 'svc-secret', undefined],
  ])('attributes %s, with no person properties', async (_, token, distinctId) => {
    const { client, captured } = await serve(
      {
        oauth: createMcpOAuth({
          resource: 'https://example.com/mcp',
          issuer: ['https://auth.example.com'],
          subjectIsUserId: true,
          verify: (credential, event) => {
            event.context.oauth = {
              sub: credential.replace(/^user-/, ''),
              email: 'ada@example.com',
            }
            return credential.startsWith('user-')
          },
          serviceTokens: [{ token: 'svc-secret', claims: { sub: 'deploy-bot' } }],
        }),
      },
      {},
      { headers: { authorization: `Bearer ${token}` } },
    )
    await using _client = client

    await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })
    await settled()

    const [call] = captured
    expect(call!.distinctId).toBe(distinctId ?? call!.properties.$session_id)
    expect(call!.properties).not.toHaveProperty('$set')
    expect(JSON.stringify(call)).not.toMatch(/ada@example\.com|deploy-bot/)
  })

  it.skipIf(onSdk)(
    'derives $session_id from the legacy session, the same on every replica',
    async () => {
      const { client, captured, sessions } = await serve({ session: true }, {}, { era: 'legacy' })
      await using _client = client

      await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })
      await client.callTool({ name: 'lookup', arguments: { id: 'o_2' } })
      await vi.waitFor(() => expect(byEvent(captured, '$mcp_tool_call')).toHaveLength(2))

      const sessionId = sessions[0]!
      const expected = `ses_${createHash('sha256').update(sessionId).digest('hex').slice(0, 32)}`
      const calls = byEvent(captured, '$mcp_tool_call')
      expect(calls.map((call) => call.properties.$session_id)).toEqual([expected, expected])
      expect(calls[0]!.properties.$mcp_protocol_version).toBe('2025-11-25')
      // Legacy calls carry no clientInfo; the session's handshake supplies it.
      for (const call of calls)
        expect(call.properties).toMatchObject({
          $mcp_client_name: 'nitro-mcp-toolkit-test-client',
          $mcp_client_version: '0.0.0',
          $mcp_session_source: 'transport',
        })

      // The handshake opens the session, so it carries the same id as the calls.
      const [initialize] = byEvent(captured, '$mcp_initialize')
      expect(initialize!.distinctId).toBe(expected)
      expect(initialize!.timestamp!.getTime()).toBeLessThanOrEqual(calls[0]!.timestamp!.getTime())
      expect(initialize!.properties).toMatchObject({
        $mcp_source: 'posthog_mcp_analytics',
        $session_id: expected,
        $mcp_session_source: 'transport',
        $mcp_server_name: 'orders',
        $mcp_server_version: '1.4.0',
        $mcp_client_name: 'nitro-mcp-toolkit-test-client',
        $mcp_protocol_version: '2025-11-25',
        $process_person_profile: false,
      })
    },
  )

  it('mints a stateless 2025 Mcp-Session-Id token that restores session, client and protocol on another replica', async () => {
    const replicaA = fakeClient()
    const replicaB = fakeClient()
    const handlerA = createMcpHandler({
      name: 'orders',
      version: '1.4.0',
      tools,
      observers: [posthog(replicaA.client)],
    })
    const handlerB = createMcpHandler({
      name: 'orders',
      version: '1.4.0',
      tools,
      observers: [posthog(replicaB.client)],
    })
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'user-agent': 'undici',
    }

    const initResponse = await handlerA.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'Cursor 😀', version: '3.34.8' },
          },
        }),
      }),
    )
    const token = initResponse.headers.get('mcp-session-id')
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/)
    await initResponse.text()
    await vi.waitFor(() => expect(byEvent(replicaA.captured, '$mcp_initialize')).toHaveLength(1))
    const [initEvent] = byEvent(replicaA.captured, '$mcp_initialize')
    const decoded = JSON.parse(Buffer.from(token!, 'base64url').toString('utf8'))
    const sessionId = initEvent!.properties.$session_id
    expect(decoded.sid).toMatch(/^ses_[\da-f]{32}$/)
    expect(sessionId).toBe(
      `ses_${createHash('sha256').update(`token:${decoded.sid}`).digest('hex').slice(0, 32)}`,
    )
    expect(sessionId).not.toBe(decoded.sid)
    expect(initEvent!.properties).toMatchObject({
      $mcp_session_source: 'transport',
      $mcp_client_name: 'Cursor 😀',
      $mcp_client_version: '3.34.8',
      $mcp_protocol_version: '2025-11-25',
    })

    // Replay the token on a completely separate handler instance, omitting mcp-protocol-version.
    const replayHeaders = { ...headers, 'mcp-session-id': token! }
    const listResponse = await handlerB.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: replayHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      }),
    )
    expect(listResponse.ok).toBe(true)
    await listResponse.text()

    const callResponse = await handlerB.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: replayHeaders,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'lookup', arguments: { id: 'o_1' } },
        }),
      }),
    )
    expect(callResponse.ok).toBe(true)
    await callResponse.text()

    await vi.waitFor(() => expect(byEvent(replicaB.captured, '$mcp_tools_list')).toHaveLength(1))
    await vi.waitFor(() => expect(byEvent(replicaB.captured, '$mcp_tool_call')).toHaveLength(1))

    for (const event of [
      byEvent(replicaB.captured, '$mcp_tools_list')[0]!,
      byEvent(replicaB.captured, '$mcp_tool_call')[0]!,
    ]) {
      expect(event.properties).toMatchObject({
        $session_id: sessionId,
        $mcp_session_source: 'transport',
        $mcp_client_name: 'Cursor 😀',
        $mcp_client_version: '3.34.8',
        $mcp_protocol_version: '2025-11-25',
      })
    }

    // Modern 2026-07-28 requests ignore legacy session tokens.
    const modernResponse = await handlerB.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          ...replayHeaders,
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/call',
          'mcp-name': 'lookup',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'lookup',
            arguments: { id: 'o_2' },
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
    )
    expect(modernResponse.ok).toBe(true)
    await modernResponse.text()

    await vi.waitFor(() => expect(byEvent(replicaB.captured, '$mcp_tool_call')).toHaveLength(2))
    const modernEvent = byEvent(replicaB.captured, '$mcp_tool_call')[1]!
    expect(modernEvent.properties.$session_id).not.toBe(sessionId)
    expect(modernEvent.properties.$mcp_session_source).toBe('generated')
    expect(modernEvent.properties).not.toHaveProperty('$mcp_client_name')
  })

  it('uses a replayed token clientName to recognize _meta conversation IDs and ignores non-token headers when stateless', async () => {
    const fake = fakeClient()
    const handler = createMcpHandler({
      name: 'orders',
      version: '1.4.0',
      tools,
      observers: [posthog(fake.client)],
    })
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'user-agent': 'undici',
    }

    const initResponse = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'codex-mcp-client', version: '0.174.0' },
          },
        }),
      }),
    )
    const token = initResponse.headers.get('mcp-session-id')!
    await initResponse.text()

    const codexId = '019A4F2E-1C3D-7B8A-9E0F-1A2B3C4D5E6F'
    const callResponse = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { ...headers, 'mcp-session-id': token, 'mcp-protocol-version': '2025-11-25' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'lookup', arguments: { id: 'o_1' }, _meta: { sessionId: codexId } },
        }),
      }),
    )
    await callResponse.text()
    await vi.waitFor(() => expect(byEvent(fake.captured, '$mcp_tool_call')).toHaveLength(1))

    // Non-token headers (such as a stale UUID) are ignored on a stateless endpoint.
    for (const [id, body] of [
      [3, { jsonrpc: '2.0', id: 3, method: 'tools/list' }],
      [
        4,
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'lookup', arguments: { id: 'o_2' } },
        },
      ],
    ] as const) {
      const response = await handler.fetch(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: {
            ...headers,
            'mcp-session-id': '550e8400-e29b-41d4-a716-446655440000',
            'mcp-protocol-version': '2025-11-25',
          },
          body: JSON.stringify(body),
        }),
      )
      await response.text()
      expect(id).toBeGreaterThan(0)
    }

    await vi.waitFor(() => expect(byEvent(fake.captured, '$mcp_tool_call')).toHaveLength(2))
    await vi.waitFor(() => expect(byEvent(fake.captured, '$mcp_tools_list')).toHaveLength(1))

    const [codexCall, staleCall] = byEvent(fake.captured, '$mcp_tool_call')
    expect(codexCall!.properties).toMatchObject({
      $session_id: `ses_${createHash('sha256').update(`sessionId:${codexId.toLowerCase()}`).digest('hex').slice(0, 32)}`,
      $mcp_session_source: 'client_metadata',
      $mcp_client_name: 'codex-mcp-client',
    })
    const [staleList] = byEvent(fake.captured, '$mcp_tools_list')
    expect(staleList!.properties.$mcp_session_source).toBe('generated')
    expect(staleCall!.properties.$mcp_session_source).toBe('generated')
    expect(staleList!.properties.$session_id).not.toBe(staleCall!.properties.$session_id)

    // Crafted tokens with arbitrary non-session IDs (such as an app user ID) are rejected.
    const forgedToken = Buffer.from(JSON.stringify({ sid: 'u_42', cn: 'Cursor' })).toString(
      'base64url',
    )
    const forgedResponse = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          ...headers,
          'mcp-session-id': forgedToken,
          'mcp-protocol-version': '2025-11-25',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'lookup', arguments: { id: 'o_3' } },
        }),
      }),
    )
    await forgedResponse.text()
    await vi.waitFor(() => expect(byEvent(fake.captured, '$mcp_tool_call')).toHaveLength(3))
    const forgedCall = byEvent(fake.captured, '$mcp_tool_call')[2]!
    expect(forgedCall.distinctId).toMatch(/^ses_[\da-f]{32}$/)
    expect(forgedCall.distinctId).not.toBe('u_42')
    expect(forgedCall.properties.$mcp_session_source).toBe('generated')
    expect(forgedCall.properties).not.toHaveProperty('$mcp_client_name')
  })

  it('does not mint Mcp-Session-Id on stateless legacy initialize without posthog()', async () => {
    const handler = createMcpHandler({ name: 'orders', version: '1.4.0', tools })
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'Cursor', version: '3.34.8' },
          },
        }),
      }),
    )
    expect(response.ok).toBe(true)
    expect(response.headers.get('mcp-session-id')).toBeNull()
    await response.text()
  })

  it.each([
    ['groups calls by the conversation Claude Code names', 'claude-code/2.1.0 (cli)', true],
    ['ignores the same key from a client that does not define it', 'curl/8.14.1', false],
  ])('%s in _meta', async (_, userAgent, grouped) => {
    const { client, captured } = await serve({}, {}, { headers: { 'user-agent': userAgent } })
    await using _client = client
    const call = (conversation: string, id: string) =>
      client.callTool({
        name: 'lookup',
        arguments: { id },
        _meta: { 'com.anthropic/session': conversation },
      })

    await call('Conv-A', 'o_1')
    await call('Conv-A', 'o_2')
    await call('conv-a', 'o_3')
    await vi.waitFor(() => expect(byEvent(captured, '$mcp_tool_call')).toHaveLength(3))

    const calls = byEvent(captured, '$mcp_tool_call')
    const ids = calls.map((event) => event.properties.$session_id)
    if (grouped) {
      const hash = (id: string) =>
        `ses_${createHash('sha256').update(`com.anthropic/session:${id}`).digest('hex').slice(0, 32)}`
      expect(ids).toEqual([hash('Conv-A'), hash('Conv-A'), hash('conv-a')])
      expect(calls.map((event) => event.properties.$mcp_session_source)).toEqual([
        'client_metadata',
        'client_metadata',
        'client_metadata',
      ])
    } else {
      expect(new Set(ids).size).toBe(3)
      expect(calls.map((event) => event.properties.$mcp_session_source)).toEqual([
        'generated',
        'generated',
        'generated',
      ])
    }
    expect(JSON.stringify(captured)).not.toMatch(/conv-a/i)
  })

  it('groups OpenCode calls by ai.opencode/sessionID and rejects the nil UUID on UUID conversation keys', async () => {
    const openCode = await serve({}, {}, { headers: { 'user-agent': 'opencode/latest/2.5.1/cli' } })
    await using _openCode = openCode.client
    await openCode.client.callTool({
      name: 'lookup',
      arguments: { id: 'o_1' },
      _meta: { 'ai.opencode/sessionID': 'ses_opencode_1' },
    })
    await openCode.client.callTool({
      name: 'lookup',
      arguments: { id: 'o_2' },
      _meta: { 'ai.opencode/sessionID': 'ses_opencode_1' },
    })
    await vi.waitFor(() => expect(byEvent(openCode.captured, '$mcp_tool_call')).toHaveLength(2))

    const expectedOpenCode = `ses_${createHash('sha256').update('ai.opencode/sessionID:ses_opencode_1').digest('hex').slice(0, 32)}`
    expect(
      byEvent(openCode.captured, '$mcp_tool_call').map((event) => ({
        sessionId: event.properties.$session_id,
        source: event.properties.$mcp_session_source,
      })),
    ).toEqual([
      { sessionId: expectedOpenCode, source: 'client_metadata' },
      { sessionId: expectedOpenCode, source: 'client_metadata' },
    ])

    const codex = await serve({}, {}, { headers: { 'user-agent': 'codex-mcp-client/0.174.0' } })
    await using _codex = codex.client
    await codex.client.callTool({
      name: 'lookup',
      arguments: { id: 'o_1' },
      _meta: { sessionId: '00000000-0000-0000-0000-000000000000' },
    })
    await codex.client.callTool({
      name: 'lookup',
      arguments: { id: 'o_2' },
      _meta: { sessionId: '00000000-0000-0000-0000-000000000000' },
    })
    await vi.waitFor(() => expect(byEvent(codex.captured, '$mcp_tool_call')).toHaveLength(2))

    const codexCalls = byEvent(codex.captured, '$mcp_tool_call')
    expect(codexCalls[0]!.properties.$session_id).not.toBe(codexCalls[1]!.properties.$session_id)
    expect(codexCalls.map((event) => event.properties.$mcp_session_source)).toEqual([
      'generated',
      'generated',
    ])
  })

  it('sends feedback as $mcp_feedback, and not as a tool call', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { client, captured } = await serve({ feedback: feedback() })
    await using _client = client

    await client.callTool({
      name: 'send-feedback',
      arguments: {
        kind: 'missing',
        summary: 'No tool to cancel several orders in one call.',
        impact: 'worked_around',
        details: 'Called cancel-order 12 times for ada@example.com.',
        task: 'Cancel a batch of orders',
      },
    })
    await settled()

    expect(captured.map((message) => message.event)).toEqual(['$mcp_feedback'])
    const [report] = captured
    expect(report!.uuid).toMatch(/^[\da-f-]{36}$/)
    expect(report!.properties).toMatchObject({
      $mcp_source: 'posthog_mcp_analytics',
      $mcp_server_name: 'orders',
      $mcp_feedback_type: 'missing_capability',
      $mcp_feedback_kind: 'missing',
      $mcp_feedback_summary: 'No tool to cancel several orders in one call.',
      $mcp_feedback_details: 'Called cancel-order 12 times for [REDACTED_EMAIL].',
      $mcp_feedback_task: 'Cancel a batch of orders',
      $mcp_feedback_impact: 'worked_around',
      $mcp_feedback_task_completed: true,
      $mcp_intent:
        'No tool to cancel several orders in one call.\n\nCalled cancel-order 12 times for [REDACTED_EMAIL].',
      $process_person_profile: false,
    })
    expect(report!.properties.$session_id).toMatch(/^ses_/)
  })

  it('sends $mcp_tools_list with the listed names, and $mcp_resource_read without the body', async () => {
    const { client, captured } = await serve({
      resources: [
        defineMcpResource({
          name: 'invoice',
          uri: 'orders://invoice?token=abc123',
          handler: () => 'Invoice body for ada@example.com',
        }),
      ],
    })
    await using _client = client

    await client.listTools()
    await client.readResource({ uri: 'orders://invoice?token=abc123' })
    await vi.waitFor(() => expect(byEvent(captured, '$mcp_resource_read')).toHaveLength(1))
    await vi.waitFor(() => expect(byEvent(captured, '$mcp_tools_list')).toHaveLength(1))

    const [list] = byEvent(captured, '$mcp_tools_list')
    expect(list!.properties).toMatchObject({
      $mcp_source: 'posthog_mcp_analytics',
      $mcp_server_name: 'orders',
      $mcp_listed_tool_names: ['lookup', 'charge', 'stock', 'refund', 'ship'],
      $mcp_client_name: 'nitro-mcp-toolkit-test-client',
      $mcp_protocol_version: '2026-07-28',
      $process_person_profile: false,
    })
    expect(list!.properties.$session_id).toMatch(/^ses_/)

    const [read] = byEvent(captured, '$mcp_resource_read')
    expect(read!.properties).toMatchObject({
      $mcp_resource_name: 'orders://invoice?token=[REDACTED]',
      $mcp_is_error: false,
      $mcp_duration_ms: expect.any(Number),
    })
    expect(JSON.stringify(captured)).not.toContain('Invoice body')
    // The 2026-07-28 revision has no handshake.
    expect(byEvent(captured, '$mcp_initialize')).toEqual([])
  })

  it('sends the model as $mcp_llm_model on tool calls and feedback', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { client, captured } = await serve({ model: true, feedback: feedback() })
    await using _client = client

    await client.callTool({
      name: 'lookup',
      arguments: { id: 'o_1', llm_model: 'claude-opus-4-8' },
    })
    await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'missing', summary: 'No bulk cancel.' },
      _meta: { 'x-codex-turn-metadata': { model: 'gpt-5.3-codex' } },
    })
    await vi.waitFor(() => expect(captured).toHaveLength(2))

    expect(byEvent(captured, '$mcp_tool_call')[0]!.properties).toMatchObject({
      $mcp_llm_model: 'claude-opus-4-8',
      $mcp_llm_model_source: 'self_reported',
    })
    expect(byEvent(captured, '$mcp_feedback')[0]!.properties).toMatchObject({
      $mcp_llm_model: 'gpt-5.3-codex',
      $mcp_llm_model_source: 'client_metadata',
    })
    expect(JSON.stringify(captured)).not.toContain('"llm_model"')
  })

  it('sends no arguments or results by default', async () => {
    const { client, captured } = await serve()
    await using _client = client

    await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })
    await vi.waitFor(() => expect(captured).toHaveLength(1))

    expect(captured[0]!.properties).not.toHaveProperty('$mcp_parameters')
    expect(captured[0]!.properties).not.toHaveProperty('$mcp_response')
    expect(captured[0]!.properties).not.toHaveProperty('$mcp_response_truncated')
  })

  it('sends the response size of every call, without payloads', async () => {
    const { client, captured } = await serve()
    await using _client = client

    await client.callTool({ name: 'stock' })
    await vi.waitFor(() => expect(captured).toHaveLength(1))

    // {"content":[{"type":"text","text":"Out of stock"}],"isError":true}
    expect(captured[0]!.properties).toMatchObject({
      $mcp_response_bytes: 66,
      output_tokens: 17,
    })
  })

  it('sends redacted arguments and results with payloads, without the intent argument', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client, captured } = await serve(
      {
        intent: true,
        tools: [
          defineMcpTool({
            name: 'profile',
            inputSchema: z.object({ email: z.string(), apiKey: z.string() }),
            handler: ({ email }) => ({
              content: [
                { type: 'text', text: `Profile of ${email}` },
                { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
              ],
            }),
          }),
        ],
      },
      { payloads: true },
    )
    await using _client = client

    await client.callTool({
      name: 'profile',
      arguments: { email: 'ada@example.com', apiKey: 'k_live_1234', context: 'Looking up a user' },
    })
    await vi.waitFor(() => expect(captured).toHaveLength(1))

    const { properties } = captured[0]!
    expect(properties.$mcp_parameters).toEqual({
      request: {
        method: 'tools/call',
        params: { name: 'profile', arguments: { email: '[REDACTED_EMAIL]', apiKey: '[redacted]' } },
      },
    })
    expect(properties.$mcp_response).toMatchObject({
      content: [
        { type: 'text', text: 'Profile of [REDACTED_EMAIL]' },
        { type: 'text', text: '[image omitted]' },
      ],
    })
    expect(JSON.stringify(captured)).not.toContain('k_live_1234')
    expect(properties).not.toHaveProperty('$mcp_response_truncated')
  })

  it('shortens payload strings to keep the event under 100 KB, never the required properties', async () => {
    const { client, captured } = await serve(
      {
        tools: [
          defineMcpTool({
            name: 'dump',
            inputSchema: z.object({ notes: z.string() }),
            handler: () => ({
              content: Array.from({ length: 10 }, () => ({
                type: 'text' as const,
                text: 'r '.repeat(20_000),
              })),
            }),
          }),
        ],
      },
      { payloads: true },
    )
    await using _client = client

    await client.callTool({ name: 'dump', arguments: { notes: 'n '.repeat(20_000) } })
    await vi.waitFor(() => expect(captured).toHaveLength(1))

    const { properties } = captured[0]!
    expect(new TextEncoder().encode(JSON.stringify(properties)).length).toBeLessThanOrEqual(100_000)
    expect(properties).toMatchObject({
      $mcp_tool_name: 'dump',
      $mcp_is_error: false,
      $mcp_response_truncated: true,
    })
    // The size is the full result's, not the shortened payload's.
    expect(properties.$mcp_response_bytes).toBeGreaterThan(400_000)
    // The response's strings shrink first; the parameters keep the full 32 KB cut.
    expect(properties.$mcp_parameters).toMatchObject({
      request: { params: { arguments: { notes: expect.stringMatching(/^.{32768}$/s) } } },
    })
    expect(properties.$mcp_response).toEqual({
      content: Array.from({ length: 10 }, () => ({
        type: 'text',
        text: expect.stringMatching(/^.{4096}$/s),
      })),
    })
  })

  it('flushes after the request when asked, once its events are captured', async () => {
    const { client, captured, flush } = await serve({}, { flush: true })
    await using _client = client

    const order: string[] = []
    flush.mockImplementation(async () => void order.push(`flush after ${captured.length}`))
    await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })
    await settled()

    // The client's earlier requests flush too; the tool call's flush follows its capture.
    expect(order.at(-1)).toBe('flush after 1')
  })

  it('never flushes by default', async () => {
    const { client, flush } = await serve()
    await using _client = client

    await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })
    await settled()

    expect(flush).not.toHaveBeenCalled()
  })
})
