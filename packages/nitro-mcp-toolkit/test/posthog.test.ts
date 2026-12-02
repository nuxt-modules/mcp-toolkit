import { createHash } from 'node:crypto'
import { createError } from 'h3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createMcpHandler, defineMcpObserver, defineMcpTool } from '../src/runtime/index.ts'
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

  it.skipIf(onSdk)(
    'derives $session_id from the legacy session, the same on every replica',
    async () => {
      const { client, captured, sessions } = await serve({ session: true }, {}, { era: 'legacy' })
      await using _client = client

      await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })
      await client.callTool({ name: 'lookup', arguments: { id: 'o_2' } })
      await vi.waitFor(() => expect(captured).toHaveLength(2))

      const sessionId = sessions[0]!
      const expected = `ses_${createHash('sha256').update(sessionId).digest('hex').slice(0, 32)}`
      expect(captured.map((call) => call.properties.$session_id)).toEqual([expected, expected])
      expect(captured[0]!.properties.$mcp_protocol_version).toBe('2025-11-25')
    },
  )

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
