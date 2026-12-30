import { createError, useLogger } from 'evlog'
import { createMiddlewareLogger } from 'evlog/toolkit'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  createMcpEventLog,
  createMcpHandler,
  createMcpOAuth,
  defineMcpEvent,
  defineMcpTool,
} from '../src/runtime/index.ts'
import { evlog } from '../src/runtime/evlog.ts'
import {
  createMcpTestClient,
  createMockWebhookReceiver,
  pollMcpEvent,
  streamMcpEvent,
  subscribeMcpEvent,
} from '../src/testing/index.ts'
import type { WideEvent } from 'evlog'
import type { McpHandlerOptions } from '../src/runtime/index.ts'
import type { McpEvlogOptions } from '../src/runtime/evlog.ts'

const refund = defineMcpTool({
  name: 'refund',
  tags: ['billing'],
  inputSchema: z.object({ orderId: z.string() }),
  handler: ({ orderId }, event) => {
    useLogger(event).set({ order: { id: orderId } })
    throw createError({
      message: 'Refund window closed',
      status: 409,
      why: 'Order older than 30 days',
      fix: 'Escalate to support',
    })
  },
})

const lookup = defineMcpTool({
  name: 'lookup',
  inputSchema: z.object({ user: z.string(), password: z.string(), note: z.string() }),
  handler: ({ user }) => ({ found: user }),
})

const soft = defineMcpTool({
  name: 'soft',
  handler: () => ({ content: [{ type: 'text', text: 'no stock' }], isError: true }),
})

function hasOperation(event: WideEvent): boolean {
  return typeof event.mcp === 'object' && event.mcp !== null && 'operation' in event.mcp
}

/** Serve standalone: the observer owns the request logger and emits to `drain`. */
async function standalone(
  options: McpHandlerOptions,
  evlogOptions: McpEvlogOptions = {},
  headers?: Record<string, string>,
) {
  const events: WideEvent[] = []
  const client = await createMcpTestClient(
    createMcpHandler({
      name: 'billing',
      version: '1.0.0',
      ...options,
      observers: [evlog({ ...evlogOptions, drain: ({ event }) => void events.push(event) })],
    }),
    { headers },
  )
  const operationEvent = () => events.filter(hasOperation).at(-1)
  return { client, events, operationEvent }
}

describe('evlog()', () => {
  it('writes one wide event with MCP fields, the tool’s own fields and the original error', async () => {
    const { client, operationEvent } = await standalone({ tools: [refund] })
    await using _client = client

    const result = await client.callTool({ name: 'refund', arguments: { orderId: 'o_42' } })

    expect(result.isError).toBe(true)
    await expect.poll(operationEvent).toBeDefined()
    const event = operationEvent()!
    expect(event).toMatchObject({
      level: 'error',
      method: 'POST',
      path: '/mcp',
      status: 200,
      order: { id: 'o_42' },
      mcp: {
        server: { name: 'billing' },
        method: { name: 'tools/call' },
        protocol: { version: '2026-07-28' },
        era: 'modern',
        operation: {
          kind: 'tool',
          outcome: 'error',
          tags: ['billing'],
          duration_ms: expect.any(Number),
        },
      },
      gen_ai: { operation: { name: 'execute_tool' }, tool: { name: 'refund' } },
      jsonrpc: { request: { id: expect.any(String) } },
      error: {
        message: 'Refund window closed',
        why: 'Order older than 30 days',
        fix: 'Escalate to support',
        type: 'EvlogError',
      },
    })
    expect(event).not.toHaveProperty('gen_ai.tool.call.arguments')
  })

  it('records the agent intent and model on the wide event', async () => {
    const { client, operationEvent } = await standalone({
      tools: [lookup],
      intent: true,
      model: true,
    })
    await using _client = client

    await client.callTool({
      name: 'lookup',
      arguments: {
        user: 'ada',
        password: 'p',
        note: 'n',
        context: 'Checking an account',
        llm_model: 'gpt-5.2',
      },
    })

    await expect.poll(operationEvent).toBeDefined()
    expect(operationEvent()).toMatchObject({
      mcp: {
        tool: { intent: 'Checking an account' },
        client: { name: 'nitro-mcp-toolkit-test-client', model: 'gpt-5.2' },
      },
    })
  })

  it('keeps the level of a tool that returns isError, and sets no error fields', async () => {
    const { client, operationEvent } = await standalone({ tools: [soft] })
    await using _client = client

    await client.callTool({ name: 'soft' })

    await expect.poll(operationEvent).toBeDefined()
    const event = operationEvent()!
    expect(event).toMatchObject({
      level: 'info',
      mcp: {
        operation: { outcome: 'tool_error' },
        // {"content":[{"type":"text","text":"no stock"}],"isError":true}
        response: { bytes: 62, estimated_tokens: 16 },
      },
    })
    expect(event).not.toHaveProperty('error')
  })

  it('redacts captured arguments before truncating them', async () => {
    const { client, operationEvent } = await standalone(
      { tools: [lookup] },
      {
        redact: { paths: ['**.password'], builtins: false },
        arguments: { maxLength: 40 },
        result: true,
      },
    )
    await using _client = client

    await client.callTool({
      name: 'lookup',
      arguments: { password: 'hunter2hunter2hunter2', user: 'ada', note: 'x'.repeat(50) },
    })

    await expect.poll(operationEvent).toBeDefined()
    const event = operationEvent()!
    // Truncation cuts the JSON inside the password: only redaction before it hides the value.
    expect(event).toMatchObject({
      gen_ai: {
        tool: {
          call: {
            arguments: expect.stringMatching(/^.{40}…$/),
            result: expect.stringContaining('ada'),
          },
        },
      },
    })
    expect(JSON.stringify(event)).not.toContain('hunter2')
  })

  it.for([
    ['a plain object', {}],
    [
      'an outputSchema object',
      { outputSchema: z.object({ user: z.string(), password: z.string() }) },
    ],
  ] as const)('redacts fields of %s inside the result text it captures', async ([, schema]) => {
    const account = defineMcpTool({
      name: 'account',
      ...schema,
      handler: () => ({ user: 'ada', password: 'leak-marker-7f3' }),
    })
    const { client, operationEvent } = await standalone(
      { tools: [account] },
      { redact: { paths: ['**.password'], builtins: false }, result: true },
    )
    await using _client = client

    const result = await client.callTool({ name: 'account' })

    // The client still receives the value; only the captured copy is redacted.
    expect(JSON.stringify(result)).toContain('leak-marker-7f3')
    await expect.poll(operationEvent).toBeDefined()
    const captured = operationEvent()!.gen_ai as { tool: { call: { result: string } } }
    expect(captured.tool.call.result).toContain('ada')
    expect(JSON.stringify(operationEvent())).not.toContain('leak-marker-7f3')
  })

  it('reports a missing scope as a warning with the scopes involved', async () => {
    const { client, operationEvent } = await standalone(
      {
        auth: {
          schemes: ['bearer'],
          validate: () => ({ sub: 'user_1', scope: 'orders:read' }),
        },
        tools: [defineMcpTool({ name: 'purge', scopes: ['orders:write'], handler: () => 'gone' })],
      },
      {},
      { authorization: 'Bearer token' },
    )
    await using _client = client

    await expect(client.callTool({ name: 'purge' })).rejects.toThrow()

    await expect.poll(operationEvent).toBeDefined()
    expect(operationEvent()).toMatchObject({
      level: 'warn',
      mcp: {
        operation: { outcome: 'refused' },
        auth: {
          authenticate: 'granted',
          scope: 'denied',
          scopes: { required: ['orders:write'], missing: ['orders:write'] },
        },
      },
      rpc: { status_code: '-32003' },
      error: { type: '-32003' },
    })
    // A subject can be an email address, so only a caller the endpoint vouches for is recorded.
    expect(JSON.stringify(operationEvent())).not.toContain('user_1')
  })

  it.each([
    ['a user as userId', 'user-u_42', { userId: 'u_42' }],
    [
      'a service token under mcp.caller',
      'svc-secret',
      { mcp: { caller: { type: 'service', id: 'deploy-bot' } } },
    ],
  ])('records %s', async (_, token, expected) => {
    const { client, operationEvent } = await standalone(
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
        tools: [soft],
      },
      {},
      { authorization: `Bearer ${token}` },
    )
    await using _client = client

    await client.callTool({ name: 'soft' })

    await expect.poll(operationEvent).toBeDefined()
    expect(operationEvent()).toMatchObject(expected)
    expect(JSON.stringify(operationEvent())).not.toContain('ada@example.com')
    if (!('userId' in expected)) expect(operationEvent()).not.toHaveProperty('userId')
  })

  it('adds to a request logger the host already attached, and leaves emitting to it', async () => {
    const events: WideEvent[] = []
    const handler = createMcpHandler({
      name: 'billing',
      version: '1.0.0',
      tools: [soft],
      observers: [evlog({ drain: () => expect.unreachable('the host owns the logger') })],
    })
    // What evlog's Nitro plugin does: one logger per HTTP request, emitted after the response.
    const host = {
      async fetch(request: Request) {
        const { logger, finish } = createMiddlewareLogger({
          method: request.method,
          path: new URL(request.url).pathname,
          drain: ({ event }) => void events.push(event),
        })
        const response = await handler.fetch(request, { log: logger })
        await finish({ status: response.status })
        return response
      },
    }
    await using client = await createMcpTestClient(host)

    await client.callTool({ name: 'soft' })

    await expect.poll(() => events.find(hasOperation)).toBeDefined()
    expect(events.find(hasOperation)).toMatchObject({
      mcp: { server: { name: 'billing' }, operation: { outcome: 'tool_error' } },
      gen_ai: { tool: { name: 'soft' } },
    })
  })

  it('populates method, protocol, era, and client on legacy 2025-* non-operation calls', async () => {
    const events: WideEvent[] = []
    const handler = createMcpHandler({
      name: 'billing',
      version: '1.0.0',
      tools: [soft],
      observers: [evlog({ drain: ({ event }) => void events.push(event) })],
    })
    await using client = await createMcpTestClient(handler, { era: 'legacy' })

    await client.listTools()

    await expect
      .poll(() => events.some((e) => (e.mcp as Record<string, any>)?.method?.name === 'tools/list'))
      .toBe(true)

    const init = events.find((e) => (e.mcp as Record<string, any>)?.method?.name === 'initialize')
    expect(init).toMatchObject({
      mcp: {
        server: { name: 'billing' },
        method: { name: 'initialize' },
        era: 'legacy',
        protocol: { version: expect.stringMatching(/^2025-/) },
        client: { name: 'nitro-mcp-toolkit-test-client', version: '0.0.0' },
      },
      jsonrpc: { request: { id: expect.any(String) } },
    })

    const list = events.find((e) => (e.mcp as Record<string, any>)?.method?.name === 'tools/list')
    expect(list).toMatchObject({
      mcp: {
        server: { name: 'billing' },
        method: { name: 'tools/list' },
        era: 'legacy',
        protocol: { version: expect.stringMatching(/^2025-/) },
      },
      jsonrpc: { request: { id: expect.any(String) } },
    })
  })

  it('records mcp.event.name and distinct poll vs subscribe methods for event operations', async () => {
    const events: WideEvent[] = []
    const log = createMcpEventLog<{ id: string }>()
    const receiver = createMockWebhookReceiver()
    const released = defineMcpEvent({
      name: 'release.published',
      payloadSchema: z.object({ id: z.string() }),
      check: (_args, position) => log.poll(position),
    })
    const handler = createMcpHandler({
      name: 'billing',
      version: '1.0.0',
      events: [released],
      eventsOptions: {
        stream: true,
        webhook: { fetch: receiver.fetch, principal: () => 'user_1' },
      },
      observers: [evlog({ drain: ({ event }) => void events.push(event) })],
    })

    await subscribeMcpEvent(handler, {
      name: 'release.published',
      delivery: { url: receiver.url, secret: receiver.secret },
    })
    await pollMcpEvent(handler, { name: 'release.published', cursor: null }, { era: 'legacy' })
    {
      await using _stream = await streamMcpEvent(handler, {
        name: 'release.published',
        cursor: null,
      })
    }

    await expect.poll(() => events.filter(hasOperation).length).toBe(3)

    const ops = events.filter(hasOperation)
    expect(ops[0]).toMatchObject({
      mcp: {
        method: { name: 'events/subscribe' },
        event: { name: 'release.published' },
        operation: { kind: 'event', outcome: 'success' },
      },
    })
    expect(ops[0]?.mcp).not.toHaveProperty('resource')
    expect(ops[1]).toMatchObject({
      mcp: {
        method: { name: 'events/poll' },
        event: { name: 'release.published' },
        operation: { kind: 'event', outcome: 'success' },
      },
    })
    expect(ops[2]).toMatchObject({
      mcp: {
        method: { name: 'events/stream' },
        event: { name: 'release.published' },
        operation: { kind: 'event', outcome: 'success' },
      },
    })
  })

  it('emits structured wide events for webhook deliveries (delivered, retrying, and failed)', async () => {
    const events: WideEvent[] = []
    const release = defineMcpEvent({
      name: 'release.delivered',
      payloadSchema: z.object({ version: z.string() }),
    })

    let mode: 'ok' | 'retry' | 'gone' = 'ok'
    const receiver = createMockWebhookReceiver<{ version: string }>({
      url: 'https://hooks.example/evlog-delivery',
    })
    const routedFetch: typeof globalThis.fetch = async (input, init) => {
      const body = String(init?.body ?? '')
      if (body.includes('"type":"verification"')) return receiver.fetch(input, init)
      if (mode === 'retry') return new Response('try again', { status: 503 })
      if (mode === 'gone') return new Response('gone', { status: 410 })
      return receiver.fetch(input, init)
    }

    const handler = createMcpHandler({
      name: 'billing',
      version: '1.0.0',
      events: [release],
      eventsOptions: {
        webhook: {
          principal: () => 'user-1',
          fetch: routedFetch,
        },
      },
      observers: [evlog({ drain: ({ event }) => void events.push(event) })],
    })

    await subscribeMcpEvent(handler, {
      name: 'release.delivered',
      delivery: { url: receiver.url, secret: receiver.secret },
    })

    mode = 'ok'
    await release.emit({ eventId: 'rel-1', data: { version: '5.0.0' } })
    mode = 'retry'
    await release.emit({ eventId: 'rel-2', data: { version: '5.0.1' } })
    mode = 'gone'
    await release.emit({ eventId: 'rel-3', data: { version: '5.0.2' } })

    const deliveryEvents = () =>
      events.filter((e) => e.method === 'WEBHOOK' && e.path === '/mcp/events/release.delivered')
    await expect.poll(() => deliveryEvents().length).toBe(3)

    const recorded = deliveryEvents()
    expect(recorded[0]).toMatchObject({
      level: 'info',
      status: 200,
      mcp: {
        event: {
          kind: 'occurrence',
          name: 'release.delivered',
          id: 'rel-1',
          outcome: 'delivered',
          attempts: 1,
        },
      },
    })
    expect(recorded[1]).toMatchObject({
      level: 'warn',
      status: 503,
      mcp: {
        event: {
          kind: 'occurrence',
          name: 'release.delivered',
          id: 'rel-2',
          outcome: 'retrying',
          status: 503,
          reason: 'http_5xx',
          attempts: 1,
        },
      },
    })
    expect(recorded[2]).toMatchObject({
      level: 'error',
      status: 410,
      mcp: {
        event: {
          kind: 'occurrence',
          name: 'release.delivered',
          id: 'rel-3',
          outcome: 'failed',
          status: 410,
          reason: 'http_4xx',
          attempts: 1,
        },
      },
    })
  })
})
