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
        $process_person_profile: false,
      },
    })
    const sessionId = call!.properties.$session_id
    expect(sessionId).toMatch(/^ses_[\da-f]{32}$/)
    expect(call!.distinctId).toBe(sessionId)
    expect(call!.properties).not.toHaveProperty('$mcp_error_type')
    expect(JSON.stringify(call)).not.toContain('o_1')
  })

  it('labels each kind of failure, and sends a scrubbed $exception only for a thrown error', async () => {
    const { client, captured, exceptions } = await serve()
    await using _client = client

    await client.callTool({ name: 'charge' })
    await client.callTool({ name: 'stock' })
    await client.callTool({ name: 'refund' })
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
    ])

    expect(exceptions.map(({ error }) => (error as Error).message)).toEqual([
      'Card declined for [REDACTED_EMAIL]',
      'Not your order',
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
        })

      // The handshake opens the session, so it carries the same id as the calls.
      const [initialize] = byEvent(captured, '$mcp_initialize')
      expect(initialize!.distinctId).toBe(expected)
      expect(initialize!.timestamp!.getTime()).toBeLessThanOrEqual(calls[0]!.timestamp!.getTime())
      expect(initialize!.properties).toMatchObject({
        $mcp_source: 'posthog_mcp_analytics',
        $session_id: expected,
        $mcp_server_name: 'orders',
        $mcp_server_version: '1.4.0',
        $mcp_client_name: 'nitro-mcp-toolkit-test-client',
        $mcp_protocol_version: '2025-11-25',
        $process_person_profile: false,
      })
    },
  )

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

    const ids = byEvent(captured, '$mcp_tool_call').map((event) => event.properties.$session_id)
    if (grouped) {
      const hash = (id: string) =>
        `ses_${createHash('sha256').update(`com.anthropic/session:${id}`).digest('hex').slice(0, 32)}`
      expect(ids).toEqual([hash('Conv-A'), hash('Conv-A'), hash('conv-a')])
    } else {
      expect(new Set(ids).size).toBe(3)
    }
    expect(JSON.stringify(captured)).not.toMatch(/conv-a/i)
  })

  it('groups stateless calls and feedback by conversation_id, and prefers client _meta when present', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { client, captured } = await serve(
      { conversationId: true, feedback: feedback() },
      { payloads: true },
      { headers: { 'user-agent': 'Raycast/1.0' } },
    )
    await using _client = client

    const first = await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })
    const last = (first.content ?? []).at(-1)
    const conversationId = JSON.parse(last && 'text' in last ? last.text : '{}').conversation_id as
      | string
      | undefined
    expect(conversationId).toBeTruthy()

    await client.callTool({
      name: 'lookup',
      arguments: { id: 'o_2', conversation_id: conversationId! },
    })
    await client.callTool({
      name: 'send-feedback',
      arguments: {
        kind: 'missing',
        summary: 'No batch lookup.',
        conversation_id: conversationId!,
      },
    })
    await vi.waitFor(() => expect(captured).toHaveLength(3))

    const expectedSession = `ses_${createHash('sha256').update(conversationId!).digest('hex').slice(0, 32)}`
    for (const event of captured) {
      expect(event.properties.$session_id).toBe(expectedSession)
      expect(event.properties.$mcp_conversation_id).toBe(conversationId)
    }
    const [call1, call2] = byEvent(captured, '$mcp_tool_call')
    expect(call2!.properties.$mcp_parameters).toEqual({
      request: { method: 'tools/call', params: { name: 'lookup', arguments: { id: 'o_2' } } },
    })
    expect(JSON.stringify(call1!.properties.$mcp_response)).not.toContain(conversationId!)

    // A recognized client naming its own conversation in _meta wins without setting $mcp_conversation_id.
    const codex = await serve(
      { conversationId: true },
      {},
      { headers: { 'user-agent': 'codex-mcp-client/1.0' } },
    )
    await using _codex = codex.client
    const metaSession = '12345678-1234-4123-8123-123456789abc'
    const fromCodex = await codex.client.callTool({
      name: 'lookup',
      arguments: { id: 'o_3', conversation_id: conversationId! },
      _meta: { sessionId: metaSession },
    })
    await vi.waitFor(() => expect(byEvent(codex.captured, '$mcp_tool_call')).toHaveLength(1))
    expect(JSON.stringify(fromCodex.content)).not.toContain('conversation_id')
    const [codexEvent] = byEvent(codex.captured, '$mcp_tool_call')
    expect(codexEvent!.properties.$session_id).toBe(
      `ses_${createHash('sha256').update(`sessionId:${metaSession}`).digest('hex').slice(0, 32)}`,
    )
    expect(codexEvent!.properties).not.toHaveProperty('$mcp_conversation_id')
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
      $mcp_listed_tool_names: ['lookup', 'charge', 'stock', 'refund'],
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
