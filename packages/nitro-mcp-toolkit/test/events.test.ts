import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHmac, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { H3Event } from 'h3'
import { z } from 'zod'
import {
  EVENTS_EXTENSION,
  createMcpEventLog,
  createMcpHandler,
  createMcpOAuth,
  defineMcpEvent,
  defineMcpObserver,
  mcpEventsRetryHandler,
} from '../src/runtime/index.ts'
import type {
  McpEventDefinition,
  McpEventsStorage,
  McpEventSubscriber,
  McpEventSubscriptionStore,
  McpHandler,
  McpHandlerOptions,
  McpWebhookOptions,
  McpWebhookSubscription,
} from '../src/runtime/index.ts'
import {
  attemptDelivery,
  createPinnedWebhookFetch,
  refuseCallbackUrl,
  verifyCallback,
} from '../src/runtime/webhook.ts'
import {
  createMcpTestClient,
  createMockWebhookReceiver,
  listMcpEvents,
  pollMcpEvent,
  streamMcpEvent,
  subscribeMcpEvent,
  unsubscribeMcpEvent,
} from '../src/testing/index.ts'
import { mcpRequest } from './helpers/request.ts'
import { memoryStorage } from './helpers/storage.ts'

// An upstream change log, where a cursor is a position in it.
const changes = [
  { id: 'c1', at: '2026-12-01T10:00:00.000Z', queue: 'web', ticketId: 'T-1', status: 'open' },
  { id: 'c2', at: '2026-12-01T10:01:00.000Z', queue: 'api', ticketId: 'T-2', status: 'open' },
  { id: 'c3', at: '2026-12-01T10:02:00.000Z', queue: 'web', ticketId: 'T-1', status: 'closed' },
]
let head = 0

const ticketUpdated = defineMcpEvent({
  name: 'ticket.updated',
  description: 'A ticket in a queue changed status',
  inputSchema: z.object({ queue: z.string() }),
  payloadSchema: z.object({ ticketId: z.string(), status: z.string() }),
  pollIntervalMs: 5000,
  authorize: ({ queue }) => queue !== 'secret',
  check({ queue }, { cursor, maxEvents }) {
    if (cursor === null) return { events: [], cursor: String(head) }
    const from = Number(cursor)
    const to = Math.min(head, from + maxEvents)
    return {
      events: changes
        .slice(from, to)
        .filter((change) => change.queue === queue)
        .map(({ id, at, ticketId, status }) => ({
          eventId: id,
          timestamp: at,
          data: { ticketId, status },
        })),
      cursor: String(to),
      hasMore: to < head,
    }
  },
})

const broken = defineMcpEvent({
  name: 'broken',
  payloadSchema: z.object({ count: z.number().int() }),
  check: () => ({ events: [{ eventId: 'b1', data: { count: 1.5 } }], cursor: '1' }),
})

const scoped = defineMcpEvent({
  name: 'billing.paid',
  scopes: ['billing:read'],
  payloadSchema: z.object({ invoiceId: z.string() }),
  check: () => ({ events: [], cursor: null }),
})

function serve(options: McpHandlerOptions = {}) {
  return createMcpHandler({ events: [ticketUpdated, broken, scoped], ...options })
}

async function rpc(
  handler: McpHandler,
  method: string,
  params: Record<string, unknown> = {},
  options?: Parameters<typeof mcpRequest>[2],
) {
  const response = await handler.fetch(mcpRequest(method, params, options))
  return (await response.json()) as {
    result?: Record<string, unknown>
    error?: { code: number; message: string; data?: Record<string, unknown> }
  }
}

describe('MCP Events', () => {
  it('advertises the extension, and the top-level capability ChatGPT reads', async () => {
    const { result } = await rpc(serve(), 'server/discover')
    expect(result?.capabilities).toMatchObject({
      extensions: { [EVENTS_EXTENSION]: {} },
      events: {},
    })
  })

  it('leaves the top-level capability out when told to', async () => {
    const { result } = await rpc(serve({ eventsOptions: { chatgpt: false } }), 'server/discover')
    expect(result?.capabilities).toMatchObject({ extensions: { [EVENTS_EXTENSION]: {} } })
    expect(result?.capabilities).not.toHaveProperty('events')
  })

  it('lists event types with their schemas and delivery modes', async () => {
    const { result } = await rpc(serve(), 'events/list')
    expect(result?.resultType).toBe('complete')
    expect(result?.events).toEqual([
      expect.objectContaining({
        name: 'ticket.updated',
        description: 'A ticket in a queue changed status',
        delivery: ['poll'],
        inputSchema: expect.objectContaining({
          type: 'object',
          properties: { queue: { type: 'string' } },
        }),
        payloadSchema: expect.objectContaining({
          properties: { ticketId: { type: 'string' }, status: { type: 'string' } },
        }),
      }),
      expect.objectContaining({ name: 'broken', inputSchema: { type: 'object' } }),
      expect.objectContaining({ name: 'billing.paid', _meta: { scopes: ['billing:read'] } }),
    ])
  })

  it('starts from now, then delivers what matches the arguments, a page at a time', async () => {
    const handler = serve()
    head = 1
    const start = await rpc(handler, 'events/poll', {
      name: 'ticket.updated',
      arguments: { queue: 'web' },
      cursor: null,
    })
    // c1 happened before the subscription, so it is not replayed.
    expect(start.result).toMatchObject({
      resultType: 'complete',
      events: [],
      cursor: '1',
      truncated: false,
      hasMore: false,
      nextPollMs: 5000,
    })

    head = 3
    const page = await rpc(handler, 'events/poll', {
      name: 'ticket.updated',
      arguments: { queue: 'web' },
      cursor: '1',
      maxEvents: 1,
    })
    // c2 is for another queue: the cursor moves past it with nothing delivered.
    expect(page.result).toMatchObject({ events: [], cursor: '2', hasMore: true })

    const next = await rpc(handler, 'events/poll', {
      name: 'ticket.updated',
      arguments: { queue: 'web' },
      cursor: '2',
    })
    expect(next.result).toMatchObject({
      events: [
        {
          eventId: 'c3',
          name: 'ticket.updated',
          timestamp: '2026-12-01T10:02:00.000Z',
          data: { ticketId: 'T-1', status: 'closed' },
        },
      ],
      cursor: '3',
      hasMore: false,
    })
  })

  it('refuses unknown events, invalid arguments and callers authorize turns away', async () => {
    const handler = serve()
    expect((await rpc(handler, 'events/poll', { name: 'nope', cursor: null })).error).toMatchObject(
      { code: -32023, data: { kind: 'event' } },
    )
    expect(
      (await rpc(handler, 'events/poll', { name: 'ticket.updated', arguments: {}, cursor: null }))
        .error,
    ).toMatchObject({ code: -32602 })
    expect(
      (
        await rpc(handler, 'events/poll', {
          name: 'ticket.updated',
          arguments: { queue: 'secret' },
          cursor: null,
        })
      ).error,
    ).toMatchObject({ code: -32024 })
  })

  it('requires the scopes an event type declares', async () => {
    const { error } = await rpc(serve(), 'events/poll', { name: 'billing.paid', cursor: null })
    expect(error).toMatchObject({ code: -32003 })
  })

  it('fails a poll whose data does not match the payload schema', async () => {
    const { error } = await rpc(serve(), 'events/poll', { name: 'broken', cursor: '0' })
    expect(error?.code).toBe(-32603)
  })

  it('reports each poll to observers, as it does a tool call', async () => {
    const seen: {
      kind: string
      method: string
      name: string
      arguments: unknown
      outcome: string
      code?: number
    }[] = []
    const scopeDenials: { kind?: string; name?: string; missing?: string[] }[] = []
    const handler = serve({
      observers: [
        defineMcpObserver({
          name: 'recorder',
          operation: (info) => ({
            end: ({ outcome, code }) => {
              seen.push({
                kind: info.kind,
                method: info.method,
                name: info.name,
                arguments: info.arguments,
                outcome,
                ...(code !== undefined ? { code } : {}),
              })
            },
          }),
          auth: ({ stage, kind, name, missing }) => {
            if (stage === 'scope') scopeDenials.push({ kind, name, missing })
          },
        }),
      ],
    })

    await rpc(handler, 'events/poll', {
      name: 'ticket.updated',
      arguments: { queue: 'web' },
      cursor: null,
    })
    await rpc(handler, 'events/poll', {
      name: 'ticket.updated',
      arguments: { queue: 'secret' },
      cursor: null,
    })
    await rpc(handler, 'events/poll', { name: 'billing.paid', cursor: null })

    expect(seen).toEqual([
      {
        kind: 'event',
        method: 'events/poll',
        name: 'ticket.updated',
        arguments: { queue: 'web' },
        outcome: 'success',
      },
      {
        kind: 'event',
        method: 'events/poll',
        name: 'ticket.updated',
        arguments: { queue: 'secret' },
        outcome: 'error',
        code: -32024,
      },
      {
        kind: 'event',
        method: 'events/poll',
        name: 'billing.paid',
        arguments: undefined,
        outcome: 'refused',
        code: -32003,
      },
    ])
    expect(scopeDenials).toEqual([
      { kind: 'event', name: 'billing.paid', missing: ['billing:read'] },
    ])
  })

  it('advertises and serves events to 2025-era clients unless era is modern-only', async () => {
    const handler = serve()
    const init = await handler.fetch(
      mcpRequest(
        'initialize',
        {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'probe', version: '1.0.0' },
        },
        { version: '2025-11-25' },
      ),
    )
    expect(init.status).toBe(200)
    const body = await init.text()
    expect(body).toContain(EVENTS_EXTENSION)
    expect(body).toContain('"events":{}')

    const listed = await listMcpEvents(handler, { era: 'legacy' })
    expect(listed.map((e) => e.name)).toEqual(['ticket.updated', 'broken', 'billing.paid'])

    const polled = await pollMcpEvent(
      handler,
      { name: 'ticket.updated', arguments: { queue: 'web' }, cursor: '0' },
      { era: 'legacy' },
    )
    expect(polled.events.map((e) => e.eventId)).toEqual(['c1', 'c3'])

    // Endpoints restricted to era: 'modern' still reject 2025-* clients.
    const modernOnly = serve({ era: 'modern' })
    const refusedInit = await modernOnly.fetch(
      mcpRequest(
        'initialize',
        {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'probe', version: '1.0.0' },
        },
        { version: '2025-11-25' },
      ),
    )
    expect(refusedInit.status).toBe(400)
  })
})

describe('MCP Events webhook delivery', () => {
  const secret = `whsec_${Buffer.from(randomBytes(32)).toString('base64')}`
  const deployArgs = z.object({ project: z.string() })
  afterEach(() => void vi.useRealTimers())
  const deploys = () =>
    defineMcpEvent({
      name: 'deploy.finished',
      inputSchema: deployArgs,
      payloadSchema: z.object({ project: z.string(), status: z.string() }),
      authorize: ({ project }) => project !== 'secret',
      match: ({ project }, occurrence) => occurrence.data.project === project,
    })

  interface Received {
    url: string
    headers: Record<string, string>
    body: Record<string, unknown>
  }

  // A receiver that echoes verification challenges and answers other messages with `status`,
  // or with the next of `failures` for a message `fails` picks.
  function receiver(
    status = 204,
    echo = true,
    failures: number[] = [],
    fails: (body: Record<string, unknown>) => boolean = () => true,
  ) {
    const received: Received[] = []
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const headers = Object.fromEntries(new Headers(init?.headers).entries())
      const raw = String(init?.body)
      const key = Buffer.from(secret.slice('whsec_'.length), 'base64')
      const expected = createHmac('sha256', key)
        .update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${raw}`)
        .digest('base64')
      expect(headers['webhook-signature']).toBe(`v1,${expected}`)
      const body = JSON.parse(raw) as Record<string, unknown>
      received.push({ url: String(input), headers, body })
      if (body.type === 'verification')
        return echo
          ? Response.json({ challenge: body.challenge })
          : Response.json({ challenge: 'wrong' })
      return new Response(null, {
        status: (failures.length && fails(body) && failures.shift()) || status,
      })
    }
    return { received, fetch }
  }

  function webhookServer(
    fetch: typeof globalThis.fetch,
    options: {
      chatgpt?: boolean
      principal?: string | undefined
      observers?: McpHandlerOptions['observers']
    } = {},
  ) {
    const type = deploys()
    const handler = createMcpHandler({
      events: [type],
      observers: options.observers,
      eventsOptions: {
        chatgpt: options.chatgpt,
        webhook: {
          fetch,
          principal: () => ('principal' in options ? options.principal : 'user-1'),
        },
      },
    })
    return { type, handler }
  }

  const subscribe = (handler: McpHandler, project: string, url = 'https://hooks.example.com/a') =>
    rpc(handler, 'events/subscribe', {
      name: 'deploy.finished',
      arguments: { project },
      delivery: { mode: 'webhook', url, secret },
    })

  it('lists an emit-only event type as webhook-only and refuses to poll it', async () => {
    const { handler } = webhookServer(receiver().fetch)
    const { result } = await rpc(handler, 'events/list')
    expect(result?.events).toEqual([expect.objectContaining({ delivery: ['webhook'] })])
    const { error } = await rpc(handler, 'events/poll', {
      name: 'deploy.finished',
      arguments: { project: 'web' },
      cursor: null,
    })
    expect(error).toMatchObject({ code: -32026 })
  })

  it('auto-enables webhook delivery for emit-only events unless webhook is disabled or stream is set', async () => {
    const autoHandler = createMcpHandler({ events: [deploys()] })
    const listed = await rpc(autoHandler, 'events/list')
    expect(listed.result?.events).toEqual([
      expect.objectContaining({ name: 'deploy.finished', delivery: ['webhook'] }),
    ])

    // Poll-only events do not auto-enable webhooks.
    const pollOnly = createMcpHandler({
      events: [
        defineMcpEvent({
          name: 'poll.only',
          payloadSchema: z.object({ ok: z.boolean() }),
          check: () => ({ events: [], cursor: '1' }),
        }),
      ],
    })
    const pollListed = await rpc(pollOnly, 'events/list')
    expect(pollListed.result?.events).toEqual([
      expect.objectContaining({ name: 'poll.only', delivery: ['poll'] }),
    ])

    // Stream-only endpoints do not auto-enable webhooks.
    const streamOnly = createMcpHandler({
      events: [deploys()],
      eventsOptions: { stream: true },
    })
    const streamListed = await rpc(streamOnly, 'events/list')
    expect(streamListed.result?.events).toEqual([
      expect.objectContaining({ name: 'deploy.finished', delivery: ['push'] }),
    ])

    // Explicit `webhook: false` still rejects emit-only events with no delivery mode.
    expect(() =>
      createMcpHandler({ events: [deploys()], eventsOptions: { webhook: false } }),
    ).toThrow(/mcp\.EVENT_NOT_DELIVERABLE|no check function/)
  })

  it('keeps the signing secret from observers and still signs with it', async () => {
    const seen: unknown[] = []
    const { received, fetch } = receiver()
    const { handler } = webhookServer(fetch, {
      observers: [{ name: 'spy', message: ({ method, params }) => seen.push({ method, params }) }],
    })
    expect((await subscribe(handler, 'web')).result?.id).toMatch(/^sub_/)
    expect(received).toHaveLength(1)
    expect(seen).toEqual([
      {
        method: 'events/subscribe',
        params: expect.objectContaining({
          delivery: { mode: 'webhook', url: 'https://hooks.example.com/a', secret: '[REDACTED]' },
        }),
      },
    ])
  })

  it('verifies the callback once, then delivers signed occurrences that match', async () => {
    const { received, fetch } = receiver()
    const { type, handler } = webhookServer(fetch)

    const first = await subscribe(handler, 'web')
    expect(first.result).toMatchObject({ resultType: 'complete', cursor: null, truncated: false })
    const id = first.result?.id
    expect(id).toMatch(/^sub_[0-9a-f]{32}$/)
    expect(Date.parse(String(first.result?.refreshBefore))).toBeGreaterThan(Date.now())
    expect(received).toHaveLength(1)
    expect(received[0]!.body.type).toBe('verification')

    // Subscribing again is a refresh: same id, and the URL is not challenged again.
    expect((await subscribe(handler, 'web')).result?.id).toBe(id)
    const api = await subscribe(handler, 'api')
    expect(api.result?.id).not.toBe(id)
    expect(received).toHaveLength(1)

    await type.emit([
      {
        eventId: 'd1',
        timestamp: '2026-12-02T10:00:00.000Z',
        data: { project: 'web', status: 'ready' },
      },
      { eventId: 'd2', data: { project: 'docs', status: 'ready' } },
    ])
    const deliveries = received.slice(1)
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]!.body).toEqual({
      eventId: 'd1',
      name: 'deploy.finished',
      timestamp: '2026-12-02T10:00:00.000Z',
      data: { project: 'web', status: 'ready' },
      // An emit-only event type cannot replay.
      cursor: null,
    })
    expect(deliveries[0]!.headers).toMatchObject({
      'content-type': 'application/json',
      'x-mcp-subscription-id': id,
    })
  })

  it('uses a fresh webhook-id per message, never the eventId, with the ChatGPT capability on', async () => {
    const { received, fetch } = receiver()
    const { type, handler } = webhookServer(fetch)
    await subscribe(handler, 'web')
    await subscribe(handler, 'web', 'https://hooks.example.com/b')
    await type.emit({ eventId: 'd1', data: { project: 'web', status: 'ready' } })
    const ids = received.slice(2).map(({ headers }) => headers['webhook-id'])
    expect(ids).toEqual([expect.stringMatching(/^msg_[0-9a-f]{32}$/), expect.any(String)])
    expect(ids[1]).not.toBe(ids[0])

    const refusing = webhookServer(receiver(204, false).fetch)
    expect((await subscribe(refusing.handler, 'web')).error).toMatchObject({
      code: -32027,
      data: { reason: 'challenge_failed' },
    })
    expect((await subscribe(handler, 'secret')).error).toMatchObject({ code: -32024 })
    expect(
      (
        await rpc(handler, 'events/unsubscribe', {
          name: 'nope',
          delivery: { url: 'https://hooks.example.com/a' },
        })
      ).error,
    ).toMatchObject({ code: -32023, data: { kind: 'event' } })
  })

  it('stores nothing when the challenge fails', async () => {
    const { received, fetch } = receiver(204, false)
    const { type, handler } = webhookServer(fetch)
    expect((await subscribe(handler, 'web')).error).toMatchObject({
      code: -32027,
      data: { reason: 'challenge_failed' },
    })
    await type.emit({ eventId: 'd1', data: { project: 'web', status: 'ready' } })
    expect(received).toHaveLength(1)
  })

  it('requires a caller, a whsec secret, a public https URL and authorize', async () => {
    const { received, fetch } = receiver()
    const anonymous = webhookServer(fetch, { principal: undefined })
    expect((await subscribe(anonymous.handler, 'web')).error).toMatchObject({ code: -32024 })

    const { handler } = webhookServer(fetch)
    for (const url of [
      'http://hooks.example.com/a',
      'https://127.0.0.1/a',
      'https://localhost/a',
      'https://[::1]/a',
    ])
      expect((await subscribe(handler, 'web', url)).error).toMatchObject({ code: -32602 })
    const badSecret = await rpc(handler, 'events/subscribe', {
      name: 'deploy.finished',
      arguments: { project: 'web' },
      delivery: { url: 'https://hooks.example.com/a', secret: 'whsec_c2hvcnQ=' },
    })
    expect(badSecret.error).toMatchObject({ code: -32602 })
    expect((await subscribe(handler, 'secret')).error).toMatchObject({ code: -32024 })
    expect(received).toHaveLength(0)
  })

  it('unsubscribes by the same key the subscription was made with', async () => {
    const { received, fetch } = receiver()
    const { type, handler } = webhookServer(fetch)
    await subscribe(handler, 'web')
    const unsubscribe = () =>
      rpc(handler, 'events/unsubscribe', {
        name: 'deploy.finished',
        arguments: { project: 'web' },
        delivery: { url: 'https://hooks.example.com/a' },
      })
    expect((await unsubscribe()).result).toMatchObject({ resultType: 'complete' })
    expect((await unsubscribe()).error).toMatchObject({
      code: -32023,
      data: { kind: 'subscription' },
    })
    await type.emit({ eventId: 'd1', data: { project: 'web', status: 'ready' } })
    expect(received).toHaveLength(1)
  })

  it('reports deliveries to observers and keeps the subscription on 410 Gone', async () => {
    const deliveries: unknown[] = []
    const { received, fetch } = receiver(410)
    const { type, handler } = webhookServer(fetch, {
      observers: [
        defineMcpObserver({ name: 'recorder', delivery: (d) => void deliveries.push(d) }),
      ],
    })
    const { result } = await subscribe(handler, 'web')
    await type.emit({ eventId: 'd1', data: { project: 'web', status: 'ready' } })
    expect(received).toHaveLength(2)
    expect(deliveries).toEqual([
      expect.objectContaining({
        name: 'deploy.finished',
        eventId: 'd1',
        subscriptionId: result?.id,
        outcome: 'failed',
        status: 410,
        reason: 'http_4xx',
        attempts: 1,
      }),
    ])

    await type.emit({ eventId: 'd2', data: { project: 'web', status: 'ready' } })
    expect(received).toHaveLength(3)
  })

  describe('per subscriber', () => {
    const payloadSchema = z.object({
      project: z.string(),
      status: z.string(),
      commit: z.string().optional(),
    })

    function tenantServer(
      payload: McpEventDefinition<typeof deployArgs, typeof payloadSchema>['payload'],
      options: { fetch?: typeof globalThis.fetch; webhook?: Partial<McpWebhookOptions> } = {},
    ) {
      const subscribers: McpEventSubscriber[] = []
      const deliveries: { subscriptionId: string; outcome: string }[] = []
      const { received, fetch } = receiver()
      const type = defineMcpEvent({
        name: 'deploy.finished',
        inputSchema: deployArgs,
        payloadSchema,
        match: ({ project }, occurrence, subscriber) => {
          subscribers.push(subscriber)
          return occurrence.data.project === project
        },
        payload,
      })
      let caller = 'user-1'
      const handler = createMcpHandler({
        events: [type],
        observers: [
          defineMcpObserver({
            name: 'recorder',
            delivery: ({ subscriptionId, outcome }) =>
              void deliveries.push({ subscriptionId, outcome }),
          }),
        ],
        eventsOptions: {
          webhook: { fetch: options.fetch ?? fetch, principal: () => caller, ...options.webhook },
        },
      })
      const subscribeAs = async (who: string, project = 'web') => {
        caller = who
        const { result } = await subscribe(handler, project, `https://hooks.example.com/${who}`)
        return String(result?.id)
      }
      const sent = () =>
        Object.fromEntries(
          received
            .filter(({ body }) => body.eventId)
            .map(({ url, body }) => [url.slice('https://hooks.example.com/'.length), body.data]),
        )
      return { type, handler, subscribeAs, sent, subscribers, deliveries }
    }

    it('hands match the subscriber, and sends each one the payload it may read', async () => {
      const { type, subscribeAs, sent, subscribers, deliveries } = tenantServer(
        (occurrence, { principal }) => {
          if (principal === 'revoked') return null
          if (principal === 'guest') return { ...occurrence.data, commit: undefined }
          return occurrence.data
        },
      )
      const owner = await subscribeAs('owner')
      await subscribeAs('guest')
      const revoked = await subscribeAs('revoked')

      await type.emit({ eventId: 'd1', data: { project: 'web', status: 'ready', commit: 'abc' } })
      expect(sent()).toEqual({
        owner: { project: 'web', status: 'ready', commit: 'abc' },
        guest: { project: 'web', status: 'ready' },
      })
      expect(subscribers).toContainEqual({
        id: owner,
        principal: 'owner',
        name: 'deploy.finished',
        arguments: { project: 'web' },
      })
      expect(deliveries).toContainEqual({ subscriptionId: revoked, outcome: 'skipped' })
      expect(deliveries.filter(({ outcome }) => outcome === 'delivered')).toHaveLength(2)
    })

    it('refuses a projected payload that does not match the payload schema', async () => {
      const { type, subscribeAs, sent } = tenantServer(() => ({ project: 'web' }) as never)
      await subscribeAs('owner')
      await expect(
        type.emit({ eventId: 'd1', data: { project: 'web', status: 'ready' } }),
      ).rejects.toThrow(/payloadSchema/)
      expect(sent()).toEqual({})
    })

    it('keeps subscriptions in the application store, and only retries in storage', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      type Row = McpWebhookSubscription & { method: string | null }
      const rows = new Map<string, Row>()
      const subscriptions: McpEventSubscriptionStore = {
        get: (id) => rows.get(id),
        list: ({ name, principal }) =>
          [...rows.values()].filter(
            (row) =>
              (name === undefined || row.name === name) &&
              (principal === undefined || row.principal === principal),
          ),
        // The subscribing request, so a row can carry the app's own columns.
        save: (subscription, event) =>
          void rows.set(subscription.id, {
            ...subscription,
            method: event.req.headers.get('mcp-method'),
          }),
        update: (id, cursors) => {
          const row = rows.get(id)
          if (row) rows.set(id, { ...row, ...cursors })
        },
        remove: (id) => void rows.delete(id),
      }
      const storage = memoryStorage()
      const { received, fetch } = receiver(204, true, [503], (body) => Boolean(body.eventId))
      const { type, handler, subscribeAs } = tenantServer(undefined, {
        fetch,
        webhook: { storage, subscriptions },
      })

      const id = await subscribeAs('owner')
      expect(rows.get(id)).toMatchObject({
        principal: 'owner',
        arguments: { project: 'web' },
        method: 'events/subscribe',
      })
      await type.emit({ eventId: 'd1', data: { project: 'web', status: 'ready' } })
      expect([...storage.items.keys()].map((key) => key.split(':')[0])).toEqual([
        'verified',
        'pending',
      ])

      vi.setSystemTime(Date.now() + 61_000)
      await handler.retryEvents()
      const sent = received.filter(({ body }) => body.eventId)
      expect(sent.map(({ headers }) => headers['x-mcp-subscription-id'])).toEqual([id, id])
      expect([...storage.items.keys()].map((key) => key.split(':')[0])).toEqual(['verified'])

      await type.terminate({ principal: 'owner' })
      expect(rows.size).toBe(0)
    })
  })

  describe('retries', () => {
    // Answers each delivery with the next status, then 204.
    function flaky(...statuses: number[]) {
      const { received, fetch } = receiver(204, true, statuses)
      return { deliveries: () => received.filter(({ body }) => body.eventId), fetch }
    }

    function recorded(fetch: typeof globalThis.fetch) {
      const outcomes: { outcome: string; attempts: number; status?: number }[] = []
      const served = webhookServer(fetch, {
        observers: [
          defineMcpObserver({
            name: 'recorder',
            delivery: ({ outcome, attempts, status }) =>
              void outcomes.push({ outcome, attempts, status }),
          }),
        ],
      })
      return { ...served, outcomes }
    }

    it('keeps a failed delivery and sends the same message again once its retry is due', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const { deliveries, fetch } = flaky(503)
      const { type, handler, outcomes } = recorded(fetch)
      await subscribe(handler, 'web')
      await type.emit({ eventId: 'd1', data: { project: 'web', status: 'ready' } })
      expect(outcomes).toEqual([{ outcome: 'retrying', attempts: 1, status: 503 }])

      await handler.retryEvents()
      expect(deliveries()).toHaveLength(1)

      vi.setSystemTime(Date.now() + 61_000)
      await handler.retryEvents()
      expect(deliveries()).toHaveLength(2)
      expect(deliveries()[1]!.body).toEqual(deliveries()[0]!.body)
      expect(deliveries()[1]!.headers['webhook-id']).toBe(deliveries()[0]!.headers['webhook-id'])
      expect(outcomes[1]).toEqual({ outcome: 'delivered', attempts: 2, status: 204 })

      vi.setSystemTime(Date.now() + 86_400_000)
      await handler.retryEvents()
      expect(deliveries()).toHaveLength(2)
    })

    it('gives up after the last retry on the schedule', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const { deliveries, fetch } = flaky(500, 500, 500, 500, 500)
      const { type, handler, outcomes } = recorded(fetch)
      await subscribe(handler, 'web')
      await type.emit({ eventId: 'd1', data: { project: 'web', status: 'ready' } })
      // 1, 4 and 10 minutes after each failure: four attempts within 15 minutes.
      for (const wait of [60_000, 240_000, 600_000]) {
        const sent = deliveries().length
        vi.setSystemTime(Date.now() + wait - 1_000)
        await handler.retryEvents()
        expect(deliveries()).toHaveLength(sent)
        vi.setSystemTime(Date.now() + 1_000)
        await handler.retryEvents()
        expect(deliveries()).toHaveLength(sent + 1)
      }
      expect(deliveries()).toHaveLength(4)
      expect(outcomes.map(({ outcome }) => outcome)).toEqual([
        'retrying',
        'retrying',
        'retrying',
        'failed',
      ])
      vi.setSystemTime(Date.now() + 86_400_000)
      await handler.retryEvents()
      expect(deliveries()).toHaveLength(4)
    })

    it('drops pending deliveries of a subscription that was removed', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const { deliveries, fetch } = flaky(503)
      const { type, handler } = recorded(fetch)
      await subscribe(handler, 'web')
      await type.emit({ eventId: 'd1', data: { project: 'web', status: 'ready' } })
      await rpc(handler, 'events/unsubscribe', {
        name: 'deploy.finished',
        arguments: { project: 'web' },
        delivery: { url: 'https://hooks.example.com/a' },
      })
      vi.setSystemTime(Date.now() + 61_000)
      await handler.retryEvents()
      expect(deliveries()).toHaveLength(1)
    })
  })

  describe('termination', () => {
    // The same endpoint after a deploy: its event types, sharing the first one's storage.
    function redeployed(
      shared: McpEventsStorage,
      fetch: typeof globalThis.fetch,
      events: McpHandlerOptions['events'],
      prefix?: string,
    ) {
      return createMcpHandler({
        events,
        eventsOptions: {
          chatgpt: false,
          webhook: { storage: shared, fetch, principal: () => 'user-1', prefix },
        },
      })
    }

    const terminations = (received: Received[]) =>
      received.filter(({ body }) => body.type === 'terminated')

    it('ends subscriptions to an event type the endpoint no longer serves', async () => {
      const shared = memoryStorage()
      const { received, fetch } = receiver()
      const before = redeployed(shared, fetch, [deploys()])
      const { result } = await subscribe(before, 'web')

      const other = defineMcpEvent({ name: 'other', payloadSchema: z.object({}) })
      // Another endpoint's keys are its own.
      await redeployed(shared, fetch, [other], 'admin-mcp').retryEvents()
      expect(terminations(received)).toHaveLength(0)

      await redeployed(shared, fetch, [other]).retryEvents()
      const [terminated] = terminations(received)
      expect(terminated!.body).toEqual({
        type: 'terminated',
        error: {
          code: -32023,
          message: 'The event "deploy.finished" is no longer served.',
          data: { kind: 'event' },
        },
      })
      expect(terminated!.headers).toMatchObject({
        'x-mcp-subscription-id': result?.id,
        'webhook-id': expect.stringMatching(/^msg_terminated_[0-9a-f]{32}$/),
      })
      expect(await shared.getKeys('subscriptions:')).toEqual([])
    })

    it('ends subscriptions when a schema changes incompatibly, not when it grows', async () => {
      const shared = memoryStorage()
      const { received, fetch } = receiver()
      await subscribe(redeployed(shared, fetch, [deploys()]), 'web')

      const grown = defineMcpEvent({
        name: 'deploy.finished',
        inputSchema: z.object({ project: z.string(), branch: z.string().optional() }),
        payloadSchema: z.object({ project: z.string(), status: z.string(), url: z.string() }),
      })
      await redeployed(shared, fetch, [grown]).retryEvents()
      expect(terminations(received)).toHaveLength(0)

      const narrowed = defineMcpEvent({
        name: 'deploy.finished',
        inputSchema: z.object({ project: z.string() }),
        payloadSchema: z.object({ project: z.string(), status: z.string().optional() }),
      })
      await redeployed(shared, fetch, [narrowed]).retryEvents()
      expect(terminations(received).map(({ body }) => body.error)).toEqual([
        expect.objectContaining({
          code: -32026,
          data: { feature: 'payloadSchema', reason: 'schema_changed' },
        }),
      ])

      await subscribe(redeployed(shared, fetch, [deploys()]), 'web')
      const retyped = defineMcpEvent({
        name: 'deploy.finished',
        inputSchema: z.object({ project: z.number() }),
        payloadSchema: z.object({ project: z.string(), status: z.string() }),
      })
      await redeployed(shared, fetch, [retyped]).retryEvents()
      expect(terminations(received)[1]!.body.error).toMatchObject({
        data: { feature: 'inputSchema' },
      })
    })

    it('ends the subscriptions the application revokes with Forbidden, and retries the envelope', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const { received, fetch } = receiver(204, true, [503], (body) => body.type === 'terminated')
      const { type, handler } = webhookServer(fetch)
      await subscribe(handler, 'web')
      await subscribe(handler, 'api')

      await type.terminate({ principal: 'user-2' })
      await type.terminate({ principal: 'user-1', match: ({ project }) => project === 'web' })
      expect(terminations(received).map(({ body }) => body.error)).toEqual([
        {
          code: -32024,
          message: 'Access to "deploy.finished" was revoked.',
          data: { reason: 'access_revoked' },
        },
      ])

      vi.setSystemTime(Date.now() + 61_000)
      await handler.retryEvents()
      const [first, second] = terminations(received)
      expect(second!.headers['webhook-id']).toBe(first!.headers['webhook-id'])
      vi.useRealTimers()

      await type.emit([
        { eventId: 'd1', data: { project: 'web', status: 'ready' } },
        { eventId: 'd2', data: { project: 'api', status: 'ready' } },
      ])
      expect(received.filter(({ body }) => body.eventId).map(({ body }) => body.eventId)).toEqual([
        'd2',
      ])
    })
  })

  describe('replay', () => {
    const log = [
      { id: 'e1', project: 'web' },
      { id: 'e2', project: 'api' },
      { id: 'e3', project: 'web' },
    ]

    // An event type backed by a log it can read back, which the application also emits.
    function replayable(statuses: number[] = [], more = false, skip?: string) {
      const { received, fetch } = receiver(204, true, statuses)
      const type = defineMcpEvent({
        name: 'deploy.finished',
        inputSchema: z.object({ project: z.string() }),
        payloadSchema: z.object({ project: z.string() }),
        check({ project }, { cursor }) {
          if (cursor === null) return { events: [], cursor: String(log.length) }
          return {
            events: log
              .slice(Number(cursor))
              .filter((entry) => entry.project === project)
              .map(({ id, ...data }) => ({ eventId: id, data })),
            cursor: String(log.length),
            hasMore: more,
          }
        },
        match: ({ project }, occurrence) => occurrence.data.project === project,
        payload: (occurrence) => (occurrence.eventId === skip ? null : occurrence.data),
      })
      const handler = createMcpHandler({
        events: [type],
        eventsOptions: { chatgpt: false, webhook: { fetch, principal: () => 'user-1' } },
      })
      const occurrences = () =>
        received.filter(({ body }) => body.eventId).map(({ body }) => [body.eventId, body.cursor])
      const subscribeFrom = (cursor: string | null) =>
        rpc(handler, 'events/subscribe', {
          name: 'deploy.finished',
          arguments: { project: 'web' },
          delivery: { url: 'https://hooks.example.com/a', secret },
          cursor,
        })
      return { type, handler, occurrences, subscribeFrom }
    }

    it('starts a null cursor at the current position, with nothing replayed', async () => {
      const { occurrences, subscribeFrom } = replayable()
      expect((await subscribeFrom(null)).result).toMatchObject({ cursor: '3', truncated: false })
      expect(occurrences()).toEqual([])
    })

    it('replays from the supplied cursor before answering, and ignores it on a live refresh', async () => {
      const { occurrences, subscribeFrom } = replayable()
      expect((await subscribeFrom('0')).result).toMatchObject({ cursor: '3', truncated: false })
      // Only the last replayed occurrence carries the position after the replay.
      expect(occurrences()).toEqual([
        ['e1', '0'],
        ['e3', '3'],
      ])
      expect((await subscribeFrom('0')).result).toMatchObject({ cursor: '3' })
      expect(occurrences()).toHaveLength(2)
    })

    it('replays through payload, and moves the cursor past an occurrence it skips', async () => {
      const { occurrences, subscribeFrom } = replayable([], false, 'e3')
      expect((await subscribeFrom('0')).result).toMatchObject({ cursor: '3' })
      expect(occurrences()).toEqual([['e1', '0']])
      expect((await subscribeFrom('0')).result).toMatchObject({ cursor: '3' })
    })

    it('reports truncated when the replay ceiling skips occurrences', async () => {
      const { subscribeFrom } = replayable([], true)
      expect((await subscribeFrom('0')).result).toMatchObject({ truncated: true })
    })

    it('keeps the cursor behind an occurrence still waiting for a retry', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const { type, handler, occurrences, subscribeFrom } = replayable([503])
      await subscribeFrom(null)
      await type.emit({ eventId: 'e4', cursor: '4', data: { project: 'web' } })
      await type.emit({ eventId: 'e5', cursor: '5', data: { project: 'web' } })
      // e4 failed, so e5 carries the last position everything before was delivered at.
      expect(occurrences()).toEqual([
        ['e4', '4'],
        ['e5', '3'],
      ])
      expect((await subscribeFrom('3')).result).toMatchObject({ cursor: '3' })

      vi.setSystemTime(Date.now() + 61_000)
      await handler.retryEvents()
      expect((await subscribeFrom('3')).result).toMatchObject({ cursor: '5' })
    })
  })

  it('refuses an emitted occurrence that does not match the payload schema', async () => {
    const { type } = webhookServer(receiver().fetch)
    await expect(type.emit({ eventId: 'd1', data: { project: 'web' } as never })).rejects.toThrow(
      /payloadSchema/,
    )
  })
})

describe('webhook callback URLs', () => {
  it.each([
    'https://localhost/hook',
    'https://printer.local/hook',
    'https://10.0.0.1/hook',
    'https://[::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://[0:0:0:0:0:ffff:a9fe:a9fe]/hook',
    'https://[::ffff:0:192.168.0.1]/hook',
    'https://[::10.0.0.1]/hook',
    'https://[64:ff9b::7f00:1]/hook',
  ])('refuses the private address %s', (url) => {
    expect(refuseCallbackUrl(url)).toBe('delivery.url must point at a public address.')
  })

  it.each(['https://hooks.example.com/a', 'https://8.8.8.8/hook', 'https://[::ffff:8.8.8.8]/hook'])(
    'accepts the public address %s',
    (url) => {
      expect(refuseCallbackUrl(url)).toBeUndefined()
    },
  )

  it.each([
    'http://localhost:3000/hook',
    'http://sub.localhost:4000/hook',
    'http://127.0.0.1:8787/hook',
    'http://[::1]:8787/hook',
    'https://localhost/hook',
  ])('accepts local dev callback %s when allowInsecureCallbacks is enabled', (url) => {
    expect(refuseCallbackUrl(url, true)).toBeUndefined()
  })

  it.each([
    'http://169.254.169.254/latest/meta-data',
    'http://10.0.0.1/hook',
    'http://192.168.1.5/hook',
    'ftp://localhost/hook',
    'http://user:pass@localhost/hook',
  ])('still refuses %s even when allowInsecureCallbacks is enabled', (url) => {
    expect(refuseCallbackUrl(url, true)).toBeDefined()
  })
})

describe('events/subscribe observer method and createMcpEventLog()', () => {
  it('reports method "events/subscribe" (not "events/poll") when subscribe runs initial check()', async () => {
    const methods: string[] = []
    const log = createMcpEventLog<{ project: string }>()
    const deployed = defineMcpEvent({
      name: 'deploy.finished',
      inputSchema: z.object({ project: z.string() }),
      payloadSchema: z.object({ project: z.string() }),
      check: (args, position) => log.poll(position, (occ) => occ.data.project === args.project),
    })
    const mock = createMockWebhookReceiver({ url: 'http://127.0.0.1:4123/hook' })
    const handler = createMcpHandler({
      events: [deployed],
      eventsOptions: {
        webhook: {
          fetch: mock.fetch,
          principal: () => 'u1',
          allowInsecureCallbacks: true,
        },
      },
      observers: [
        {
          name: 'spy',
          operation(info) {
            methods.push(info.method)
          },
        },
      ],
    })

    const sub = await subscribeMcpEvent(handler, {
      name: 'deploy.finished',
      arguments: { project: 'web' },
      delivery: { url: mock.url, secret: mock.secret },
    })
    expect(sub.id).toMatch(/^sub_/)
    expect(methods).toEqual(['events/subscribe'])

    await pollMcpEvent(handler, {
      name: 'deploy.finished',
      arguments: { project: 'web' },
      cursor: null,
    })
    expect(methods).toEqual(['events/subscribe', 'events/poll'])
  })

  it('appends, deduplicates, filters, paginates, trims, and persists occurrences in createMcpEventLog()', async () => {
    const store = new Map<string, unknown>()
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: unknown) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
      getKeys: (base: string) => [...store.keys()].filter((k) => k.startsWith(base)),
    }
    const log = createMcpEventLog<{ kind: string }>({ storage, prefix: 'rel', maxEntries: 2 })

    expect(await log.poll({ cursor: null })).toEqual({ events: [], cursor: '0' })

    const first = await log.append({ eventId: 'e1', data: { kind: 'minor' } })
    const dup = await log.append({ eventId: 'e1', data: { kind: 'minor' } })
    expect(dup).toEqual(first)
    expect(first.cursor).toBe('1')

    await log.append({ eventId: 'e2', data: { kind: 'major' } })
    await log.append({ eventId: 'e3', data: { kind: 'major' } })

    // Cursor 0 predates trimmed entry e1 -> truncated: true
    const page1 = await log.poll({ cursor: '0', maxEvents: 1 }, (occ) => occ.data.kind === 'major')
    expect(page1.events.map((e) => e.eventId)).toEqual(['e2'])
    expect(page1.cursor).toBe('2')
    expect(page1.hasMore).toBe(true)
    expect(page1.truncated).toBe(true)

    const zero = await log.poll({ cursor: '2', maxEvents: 0 })
    expect(zero).toEqual({ events: [], cursor: '2', hasMore: true })

    const page2 = await log.poll({ cursor: '2', maxEvents: 10 })
    expect(page2.events.map((e) => e.eventId)).toEqual(['e3'])
    expect(page2.cursor).toBe('3')
    expect(page2.hasMore).toBeUndefined()

    await log.clear()
    expect(await log.poll({ cursor: null })).toEqual({ events: [], cursor: '0' })
  })
})

describe('MCP Events SSE push delivery (events/stream) and 2025-* transport', () => {
  it('advertises push delivery, streams active + replay + live emit + heartbeats, and filters via match/payload', async () => {
    const log = createMcpEventLog<{ project: string; status: string }>()
    const methods: string[] = []
    const deploy = defineMcpEvent({
      name: 'deploy.finished',
      description: 'Fires when a deploy completes.',
      inputSchema: z.object({ project: z.string() }),
      payloadSchema: z.object({ project: z.string(), status: z.string() }),
      check: (args, position) => log.poll(position, (occ) => occ.data.project === args.project),
      match: (args, occurrence) => occurrence.data.project === args.project,
      payload: (occurrence) =>
        occurrence.data.status === 'hidden'
          ? null
          : { project: occurrence.data.project, status: occurrence.data.status },
    })

    const handler = createMcpHandler({
      events: [deploy],
      eventsOptions: {
        stream: { heartbeatMs: 100, minHeartbeatMs: 25, maxHeartbeatMs: 500 },
      },
      observers: [
        {
          name: 'method-recorder',
          operation(info) {
            methods.push(info.method)
          },
        },
      ],
    })

    const listed = await listMcpEvents(handler)
    expect(listed[0]?.delivery).toEqual(['poll', 'push'])

    // Pre-populate one backlog event to verify replay on stream open.
    await log.append({
      eventId: 'dep-1',
      data: { project: 'web', status: 'ready' },
    })

    await using stream = await streamMcpEvent<{ project: string; status: string }>(handler, {
      name: 'deploy.finished',
      arguments: { project: 'web' },
      cursor: '0',
      heartbeatMs: 40,
    })

    expect(stream.active).toEqual({ cursor: '0', truncated: false, heartbeatMs: 40 })
    expect(methods).toEqual(['events/stream'])

    const replayed = await stream.nextEvent()
    expect(replayed.eventId).toBe('dep-1')
    expect(replayed.data).toEqual({ project: 'web', status: 'ready' })
    expect(replayed.cursor).toBe('1')
    expect(replayed._meta).toEqual({ 'io.modelcontextprotocol/subscriptionId': 1 })

    // Non-matching project and payload-skipped occurrence do not arrive; matching one does.
    await deploy.emit({ eventId: 'dep-other', cursor: '2', data: { project: 'api', status: 'ok' } })
    await deploy.emit({
      eventId: 'dep-secret',
      cursor: '3',
      data: { project: 'web', status: 'hidden' },
    })
    const live = await log.append({
      eventId: 'dep-4',
      data: { project: 'web', status: 'promoted' },
    })
    await deploy.emit(live)

    const pushed = await stream.nextEvent()
    expect(pushed.eventId).toBe('dep-4')
    expect(pushed.data).toEqual({ project: 'web', status: 'promoted' })
    expect(pushed.cursor).toBe(live.cursor)

    const beat = await stream.nextHeartbeat()
    expect(beat.cursor).toBe(live.cursor)
  })

  it('supports push-only events without check or webhook, enforces maxStreams, and handles termination + Vercel deadline', async () => {
    const ping = defineMcpEvent({
      name: 'ping.fired',
      payloadSchema: z.object({ seq: z.number() }),
      authorize: (_args, event) => Boolean(event.context.oauth?.sub),
    })

    const handler = createMcpHandler({
      events: [ping],
      eventsOptions: {
        chatgpt: false,
        stream: { maxStreams: 1, heartbeatMs: 5000 },
      },
      auth: {
        validate: ({ token }, event) => {
          event.context.oauth = { sub: token }
          return true
        },
      },
    })

    const listed = await listMcpEvents(handler, { headers: { authorization: 'Bearer alice' } })
    expect(listed[0]?.delivery).toEqual(['push'])

    // Open 1 stream (fills maxStreams: 1)
    const stream = await streamMcpEvent<{ seq: number }>(
      handler,
      { name: 'ping.fired' },
      { headers: { authorization: 'Bearer alice' } },
    )
    expect(stream.active.cursor).toBeNull()

    // Second concurrent stream fails before SSE opens with ResourceExhausted (-32025), in-band
    await expect(
      streamMcpEvent(handler, { name: 'ping.fired' }, { headers: { authorization: 'Bearer bob' } }),
    ).rejects.toMatchObject({ code: -32025, status: 200 })

    await ping.emit({ eventId: 'p-1', data: { seq: 1 } })
    const ev = await stream.nextEvent()
    expect(ev.data).toEqual({ seq: 1 })
    expect(ev.cursor).toBeNull()

    // Revoking alice terminates the stream with notifications/events/terminated + complete result
    await ping.terminate({ principal: 'alice' })
    await stream.waitForClose()
    expect(stream.terminated).toMatchObject({
      code: -32024,
      data: { reason: 'access_revoked' },
    })
    expect(stream.completed).toBe(true)

    // Capacity is freed after close, and Vercel deadline closes gracefully with complete result
    const VERCEL = Symbol.for('@vercel/request-context')
    const deadline = Date.now() + 5050
    Reflect.set(globalThis, VERCEL, { get: () => ({ deadline }) })
    try {
      const shortStream = await streamMcpEvent<{ seq: number }>(
        handler,
        { name: 'ping.fired' },
        { headers: { authorization: 'Bearer bob' } },
      )
      await shortStream.waitForClose()
      expect(shortStream.completed).toBe(true)
    } finally {
      Reflect.deleteProperty(globalThis, VERCEL)
    }
  })

  it('refuses events/stream when stream is disabled and rejects Mcp-Name header mismatches', async () => {
    const handler = serve()
    await expect(
      streamMcpEvent(handler, { name: 'ticket.updated', arguments: { queue: 'web' } }),
    ).rejects.toMatchObject({ code: -32026, status: 200 })

    const streamingHandler = serve({ eventsOptions: { chatgpt: false, stream: true } })
    const badHeader = await streamingHandler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream, application/json',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'events/stream',
          'mcp-name': 'wrong.name',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 7,
          method: 'events/stream',
          params: { name: 'ticket.updated', arguments: { queue: 'web' } },
        }),
      }),
    )
    expect(badHeader.status).toBe(400)
    expect(await badHeader.json()).toMatchObject({
      error: { code: -32020 },
    })
  })

  it('serves events/list, events/poll, events/subscribe, events/unsubscribe, and events/stream to 2025-11-25 legacy clients', async () => {
    const log = createMcpEventLog<{ msg: string }>()
    const notice = defineMcpEvent({
      name: 'notice.posted',
      payloadSchema: z.object({ msg: z.string() }),
      check: (_args, pos) => log.poll(pos),
    })
    const receiver = createMockWebhookReceiver()
    const handler = createMcpHandler({
      events: [notice],
      eventsOptions: {
        stream: { heartbeatMs: 1000, minHeartbeatMs: 50 },
        webhook: {
          allowInsecureCallbacks: true,
          principal: () => 'legacy-user',
          fetch: receiver.fetch,
        },
      },
    })

    // Verify raw 2025-11-25 initialize advertises both SEP-3415 extension and ChatGPT sketch capability.
    const rawInit = await handler.fetch(
      mcpRequest(
        'initialize',
        {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'legacy-probe', version: '1.0.0' },
        },
        { version: '2025-11-25' },
      ),
    )
    const rawInitText = await rawInit.text()
    expect(rawInitText).toContain('"events":{}')
    expect(rawInitText).toContain(`"${EVENTS_EXTENSION}":{}`)

    await using client = await createMcpTestClient(handler, { era: 'legacy' })

    const listed = await client.listEvents()
    expect(listed[0]?.delivery).toEqual(['poll', 'push', 'webhook'])

    const sub = await client.subscribeEvent({
      name: 'notice.posted',
      delivery: { url: receiver.url, secret: receiver.secret },
    })
    expect(sub.id).toMatch(/^sub_/)

    await using stream = await client.streamEvent<{ msg: string }>({
      name: 'notice.posted',
      cursor: null,
    })

    const occ = await log.append({ eventId: 'n-1', data: { msg: 'hello 2025' } })
    await notice.emit(occ)

    const streamed = await stream.nextEvent()
    expect(streamed.data).toEqual({ msg: 'hello 2025' })
    expect(receiver.deliveries.map((d) => d.eventId)).toEqual(['n-1'])

    const polled = await client.pollEvent<{ msg: string }>({
      name: 'notice.posted',
      cursor: '0',
    })
    expect(polled.events.map((e) => e.data.msg)).toEqual(['hello 2025'])

    await unsubscribeMcpEvent(
      handler,
      { name: 'notice.posted', delivery: { url: receiver.url } },
      { era: 'legacy' },
    )
  })

  it('preserves OAuth 401/403 WWW-Authenticate challenges on events/stream and legacy events/*', async () => {
    const log = createMcpEventLog<{ msg: string }>()
    const privateEvent = defineMcpEvent({
      name: 'audit.recorded',
      description: 'Private audit event.',
      scopes: ['audit:read'],
      payloadSchema: z.object({ msg: z.string() }),
      check: (_args, position) => log.poll(position),
    })

    const oauth = createMcpOAuth({
      resource: 'http://localhost/mcp',
      issuer: 'https://auth.example.com',
      verify: (token, event) => {
        if (token === 'reader') {
          event.context.oauth = { sub: 'u_1', scope: 'audit:read' }
          return true
        }
        if (token === 'limited') {
          event.context.oauth = { sub: 'u_2', scope: 'other:read' }
          return true
        }
        return false
      },
    })

    const handler = createMcpHandler({
      oauth,
      anonymous: true,
      events: [privateEvent],
      eventsOptions: { stream: true },
    })

    // Unauthenticated call on anonymous+OAuth endpoint must get HTTP 401 + WWW-Authenticate, not 200/-32603.
    const anonStream = await handler.fetch(
      mcpRequest('events/stream', { name: 'audit.recorded', cursor: null }),
    )
    expect(anonStream.status).toBe(401)
    expect(anonStream.headers.get('www-authenticate')).toContain('resource_metadata=')

    const anonLegacyPoll = await handler.fetch(
      mcpRequest(
        'events/poll',
        { name: 'audit.recorded', cursor: null },
        { version: '2025-11-25' },
      ),
    )
    expect(anonLegacyPoll.status).toBe(401)
    expect(anonLegacyPoll.headers.get('www-authenticate')).toContain('resource_metadata=')

    // Missing scope must get HTTP 403 + insufficient_scope challenge.
    const underScopedStream = await handler.fetch(
      mcpRequest(
        'events/stream',
        { name: 'audit.recorded', cursor: null },
        { headers: { authorization: 'Bearer limited' } },
      ),
    )
    expect(underScopedStream.status).toBe(403)
    expect(underScopedStream.headers.get('www-authenticate')).toContain('insufficient_scope')

    const underScopedLegacy = await handler.fetch(
      mcpRequest(
        'events/poll',
        { name: 'audit.recorded', cursor: null },
        { version: '2025-11-25', headers: { authorization: 'Bearer limited' } },
      ),
    )
    expect(underScopedLegacy.status).toBe(403)
    expect(underScopedLegacy.headers.get('www-authenticate')).toContain('insufficient_scope')

    // Authorized token with required scope succeeds on both.
    await using okStream = await streamMcpEvent(
      handler,
      { name: 'audit.recorded', cursor: null },
      { headers: { authorization: 'Bearer reader' } },
    )
    expect(okStream.active.cursor).toBe('0')
  })

  it('rejects non-JSON Content-Type on events/stream and legacy events/*', async () => {
    const notice = defineMcpEvent({
      name: 'notice.posted',
      description: 'Public notice.',
      payloadSchema: z.object({ msg: z.string() }),
      check: () => ({ events: [], cursor: '0' }),
    })
    const handler = createMcpHandler({
      events: [notice],
      eventsOptions: { stream: true },
    })

    const modernPlain = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'events/stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'events/stream',
          params: { name: 'notice.posted', cursor: null },
        }),
      }),
    )
    expect(modernPlain.status).toBe(415)

    const legacyPlain = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          'mcp-protocol-version': '2025-11-25',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'events/poll',
          params: { name: 'notice.posted', cursor: null },
        }),
      }),
    )
    expect(legacyPlain.status).toBe(415)
  })

  it('enforces maxStreams atomically across concurrent opens and caps streams per principal', async () => {
    let releaseReplay!: () => void
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve
    })
    const slow = defineMcpEvent({
      name: 'slow.event',
      description: 'Slow replay event.',
      payloadSchema: z.object({ ok: z.boolean() }),
      async check() {
        await replayGate
        return { events: [], cursor: '0' }
      },
    })

    const handler = createMcpHandler({
      events: [slow],
      eventsOptions: {
        chatgpt: false,
        stream: {
          maxStreams: 2,
          maxStreamsPerPrincipal: 1,
          principal: (event) => event.req.headers.get('x-user') ?? undefined,
        },
      },
    })

    // Two concurrent opens for the same principal race through async check(): only 1 may succeed.
    const first = streamMcpEvent(
      handler,
      { name: 'slow.event', cursor: null },
      { headers: { 'x-user': 'alice' } },
    )
    const second = streamMcpEvent(
      handler,
      { name: 'slow.event', cursor: null },
      { headers: { 'x-user': 'alice' } },
    )
    // A second principal still gets its own slot within maxStreams: 2.
    const bob = streamMcpEvent(
      handler,
      { name: 'slow.event', cursor: null },
      { headers: { 'x-user': 'bob' } },
    )
    // A third principal hits the global maxStreams: 2 cap even while replays are still in flight.
    const carol = streamMcpEvent(
      handler,
      { name: 'slow.event', cursor: null },
      { headers: { 'x-user': 'carol' } },
    )

    releaseReplay()

    await expect(second).rejects.toThrow(/Too many active event streams for this principal/)
    await expect(carol).rejects.toThrow(/Too many active event streams/)

    await using aliceStream = await first
    await using bobStream = await bob
    expect(aliceStream.active.cursor).toBe('0')
    expect(bobStream.active.cursor).toBe('0')
  })

  it('masks internal error messages in notifications/events/error and ignores empty-principal terminate', async () => {
    const leaky = defineMcpEvent({
      name: 'leaky.event',
      description: 'Event whose payload throws an internal error.',
      payloadSchema: z.object({ ok: z.boolean() }),
      payload() {
        throw new Error('postgres://secret:password@internal-db:5432/prod')
      },
    })

    const handler = createMcpHandler({
      events: [leaky],
      eventsOptions: { chatgpt: false, stream: true },
    })

    await using stream = await streamMcpEvent(handler, { name: 'leaky.event', cursor: null })

    // Empty-principal termination must never disconnect anonymous/public streams.
    await leaky.terminate({ principal: '' })
    expect(stream.terminated).toBeUndefined()

    await leaky.emit({ eventId: 'e-1', data: { ok: true } })
    await vi.waitFor(() => expect(stream.errors).toHaveLength(1))
    expect(stream.errors[0]).toEqual({ code: -32603, message: 'Internal error' })
  })
})

describe('webhook resilience and DX', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('requires an authenticated principal even for public events and re-verifies callbacks when the signing secret changes', async () => {
    const oauth = createMcpOAuth({
      resource: 'https://example.com/mcp',
      issuer: 'https://auth.example.com',
      verify: async (token, event) => {
        if (token !== 'valid-token') return false
        event.context.oauth = { sub: 'user-123' }
        return true
      },
    })
    const publicEvent = defineMcpEvent({
      name: 'release.published',
      public: true,
      payloadSchema: z.object({ version: z.string() }),
    })

    const receiverA = createMockWebhookReceiver<{ version: string }>({
      url: 'https://client-a.example/mcp-hook',
    })
    const receiverRotated = createMockWebhookReceiver<{ version: string }>({
      url: 'https://client-a.example/mcp-hook',
    })
    let activeReceiver = receiverA

    const storage = memoryStorage()
    const handler = createMcpHandler({
      oauth,
      anonymous: true,
      events: [publicEvent],
      eventsOptions: {
        chatgpt: false,
        webhook: {
          storage,
          fetch: (input, init) => activeReceiver.fetch(input, init),
        },
      },
    })

    // Unauthenticated callers cannot subscribe via webhook without an explicit webhook.principal.
    await expect(
      subscribeMcpEvent(handler, {
        name: 'release.published',
        delivery: { mode: 'webhook', url: receiverA.url, secret: receiverA.secret },
      }),
    ).rejects.toThrow(/authenticated caller/)

    // Signed-in subscriber verifies once and reuses the 24h verification cache when secret is unchanged.
    await subscribeMcpEvent(
      handler,
      {
        name: 'release.published',
        delivery: { mode: 'webhook', url: receiverA.url, secret: receiverA.secret },
      },
      { headers: { authorization: 'Bearer valid-token' } },
    )
    expect(receiverA.challenges).toHaveLength(1)

    await subscribeMcpEvent(
      handler,
      {
        name: 'release.published',
        delivery: { mode: 'webhook', url: receiverA.url, secret: receiverA.secret },
      },
      { headers: { authorization: 'Bearer valid-token' } },
    )
    expect(receiverA.challenges).toHaveLength(1)

    // Rotating the signing secret for the same (principal, url) forces a fresh verification challenge.
    activeReceiver = receiverRotated
    await subscribeMcpEvent(
      handler,
      {
        name: 'release.published',
        delivery: { mode: 'webhook', url: receiverRotated.url, secret: receiverRotated.secret },
      },
      { headers: { authorization: 'Bearer valid-token' } },
    )
    expect(receiverRotated.challenges).toHaveLength(1)
  })

  it('persists a write-ahead pending record before outbound fetch so mid-flight kills still retry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const eventType = defineMcpEvent({
      name: 'release.write_ahead',
      payloadSchema: z.object({ version: z.string() }),
    })
    const storage = memoryStorage()
    const receiver = createMockWebhookReceiver<{ version: string }>()

    let pendingDuringFetch: string[] = []
    let killMidFlight = false
    const inspectedFetch: typeof globalThis.fetch = async (input, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { type?: string }
      if (parsed.type !== 'verification') {
        pendingDuringFetch = await storage.getKeys('pending:')
        if (killMidFlight) {
          // Simulate a serverless kill before `fetch` ever returns or cleans up.
          return new Promise<Response>(() => {})
        }
      }
      return receiver.fetch(input, init)
    }

    const handler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        chatgpt: false,
        webhook: { storage, fetch: inspectedFetch, principal: () => 'owner' },
      },
    })
    await subscribeMcpEvent(handler, {
      name: 'release.write_ahead',
      delivery: { mode: 'webhook', url: receiver.url, secret: receiver.secret },
    })

    // Happy path: pending record exists during fetch and is removed once 2xx returns.
    await eventType.emit({ eventId: 'rel-ok', data: { version: '5.0.0' } })
    expect(pendingDuringFetch).toHaveLength(1)
    expect(await storage.getKeys('pending:')).toEqual([])

    // Crash path: fetch hangs forever; a fresh instance sharing storage delivers via retryEvents().
    killMidFlight = true
    void eventType.emit({ eventId: 'rel-killed', data: { version: '5.1.0' } })
    await vi.waitFor(async () => expect(await storage.getKeys('pending:')).toHaveLength(1))

    vi.setSystemTime(Date.now() + 61_000)
    const recovered = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        chatgpt: false,
        webhook: { storage, fetch: receiver.fetch, principal: () => 'owner' },
      },
    })
    const stats = await recovered.retryEvents()
    expect(stats).toEqual({ retried: 1, delivered: 1, failed: 0, expired: 0 })
    expect(receiver.deliveries.map((d) => d.data.version)).toEqual(['5.0.0', '5.1.0'])
    expect(await storage.getKeys('pending:')).toEqual([])
  })

  it('caps fanout concurrency to 6 and isolates subscriber errors', async () => {
    const fanout = defineMcpEvent({
      name: 'release.fanout',
      payloadSchema: z.object({ version: z.string() }),
      match: (_args, _occ, subscriber) => {
        if (subscriber.id === brokenId) throw new Error('broken match')
        return true
      },
    })
    let brokenId = ''
    let inFlight = 0
    let peak = 0
    const received = new Set<string>()
    const receivers = Array.from({ length: 10 }, (_, index) =>
      createMockWebhookReceiver<{ version: string }>({
        url: `https://sub-${index}.example/hook`,
      }),
    )

    const slowFetch: typeof globalThis.fetch = async (input, init) => {
      const target =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const receiver = receivers.find((r) => r.url === target)!
      const body = JSON.parse(String(init?.body ?? '{}')) as { type?: string }
      if (body.type === 'verification') return receiver.fetch(input, init)
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 15))
      inFlight--
      received.add(target)
      return receiver.fetch(input, init)
    }

    const handler = createMcpHandler({
      events: [fanout],
      eventsOptions: {
        chatgpt: false,
        webhook: { storage: memoryStorage(), fetch: slowFetch, principal: () => 'owner' },
      },
    })
    const subIds: string[] = []
    for (const receiver of receivers) {
      const sub = await subscribeMcpEvent(handler, {
        name: 'release.fanout',
        delivery: { mode: 'webhook', url: receiver.url, secret: receiver.secret },
      })
      subIds.push(sub.id)
    }

    brokenId = subIds[0]!
    await expect(fanout.emit({ eventId: 'rel-10', data: { version: '5.0.0' } })).rejects.toThrow(
      /broken match/,
    )
    expect(peak).toBeLessThanOrEqual(6)
    expect(received.size).toBe(9)
  })

  it('enforces atomic per-principal and endpoint webhook subscription quotas under concurrent bursts', async () => {
    const eventType = defineMcpEvent({
      name: 'release.quota',
      payloadSchema: z.object({ version: z.string() }),
    })
    let verifications = 0
    const secret = `whsec_${randomBytes(32).toString('base64')}`
    const verifyFetch: typeof globalThis.fetch = async (input, init) => {
      const target =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const body = JSON.parse(String(init?.body ?? '{}')) as { type?: string; challenge?: string }
      if (body.type === 'verification') {
        verifications++
        if (target.includes('reject-verify')) return new Response('nope', { status: 403 })
        await new Promise((resolve) => setTimeout(resolve, 5))
        return Response.json({ challenge: body.challenge })
      }
      return new Response(null, { status: 204 })
    }

    const handler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        chatgpt: false,
        webhook: {
          storage: memoryStorage(),
          fetch: verifyFetch,
          maxSubscriptions: 5,
          maxSubscriptionsPerPrincipal: 3,
          principal: (event) => event.req.headers.get('x-user') ?? undefined,
        },
      },
    })

    // 10 concurrent registrations for alice: exactly 3 succeed, 7 fail with RESOURCE_EXHAUSTED (-32025).
    const burst = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        rpc(
          handler,
          'events/subscribe',
          {
            name: 'release.quota',
            delivery: { mode: 'webhook', url: `https://alice.example/cb?i=${i}`, secret },
          },
          { headers: { 'x-user': 'alice' } },
        ),
      ),
    )
    const ok = burst.filter((res) => res.result)
    const limited = burst.filter((res) => res.error?.code === -32025)
    expect(ok).toHaveLength(3)
    expect(limited).toHaveLength(7)
    expect(verifications).toBe(3)

    const liveIndex = burst.findIndex((res) => res.result)
    const liveUrl = `https://alice.example/cb?i=${liveIndex}`

    // Refreshing an existing live subscription while at 3/3 succeeds without consuming a new slot.
    const refresh = await rpc(
      handler,
      'events/subscribe',
      {
        name: 'release.quota',
        delivery: { mode: 'webhook', url: liveUrl, secret },
      },
      { headers: { 'x-user': 'alice' } },
    )
    expect(refresh.result?.id).toMatch(/^sub_/)

    // Bob can still register up to endpoint cap (total 5 -> bob gets 2, 3rd hits endpoint cap).
    const bob1 = await rpc(
      handler,
      'events/subscribe',
      {
        name: 'release.quota',
        delivery: { mode: 'webhook', url: 'https://bob.example/cb?i=1', secret },
      },
      { headers: { 'x-user': 'bob' } },
    )
    expect(bob1.result?.id).toMatch(/^sub_/)

    // A failed callback verification rolls back the reserved slot so it does not leak quota.
    const bobFail = await rpc(
      handler,
      'events/subscribe',
      {
        name: 'release.quota',
        delivery: { mode: 'webhook', url: 'https://bob.example/reject-verify', secret },
      },
      { headers: { 'x-user': 'bob' } },
    )
    expect(bobFail.error?.code).toBe(-32027)

    const bob2 = await rpc(
      handler,
      'events/subscribe',
      {
        name: 'release.quota',
        delivery: { mode: 'webhook', url: 'https://bob.example/cb?i=2', secret },
      },
      { headers: { 'x-user': 'bob' } },
    )
    expect(bob2.result?.id).toMatch(/^sub_/)

    const bob3 = await rpc(
      handler,
      'events/subscribe',
      {
        name: 'release.quota',
        delivery: { mode: 'webhook', url: 'https://bob.example/cb?i=3', secret },
      },
      { headers: { 'x-user': 'bob' } },
    )
    expect(bob3.error?.code).toBe(-32025)

    // Unsubscribing frees a slot for alice.
    const unsub = await rpc(
      handler,
      'events/unsubscribe',
      {
        name: 'release.quota',
        delivery: { mode: 'webhook', url: liveUrl },
      },
      { headers: { 'x-user': 'alice' } },
    )
    expect(unsub.result).toMatchObject({ resultType: 'complete' })

    const aliceReplacement = await rpc(
      handler,
      'events/subscribe',
      {
        name: 'release.quota',
        delivery: { mode: 'webhook', url: 'https://alice.example/cb?i=replacement', secret },
      },
      { headers: { 'x-user': 'alice' } },
    )
    expect(aliceReplacement.result?.id).toMatch(/^sub_/)

    // Custom McpEventSubscriptionStore also enforces quotas atomically under concurrency.
    const table = new Map<string, McpWebhookSubscription>()
    const customStore: McpEventSubscriptionStore = {
      get: (id) => table.get(id),
      list: ({ name, principal }) =>
        [...table.values()].filter(
          (s) =>
            (name === undefined || s.name === name) &&
            (principal === undefined || s.principal === principal),
        ),
      save: (sub) => {
        table.set(sub.id, sub)
      },
      update: (id, cursors) => {
        const cur = table.get(id)
        if (cur) table.set(id, { ...cur, ...cursors })
      },
      remove: (id) => {
        table.delete(id)
      },
    }
    const customHandler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        chatgpt: false,
        webhook: {
          subscriptions: customStore,
          fetch: verifyFetch,
          maxSubscriptions: 3,
          maxSubscriptionsPerPrincipal: 2,
          principal: (event) => event.req.headers.get('x-user') ?? undefined,
        },
      },
    })
    const customBurst = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        rpc(
          customHandler,
          'events/subscribe',
          {
            name: 'release.quota',
            delivery: { mode: 'webhook', url: `https://custom.example/cb?i=${i}`, secret },
          },
          { headers: { 'x-user': 'carol' } },
        ),
      ),
    )
    expect(customBurst.filter((res) => res.result)).toHaveLength(2)
    expect(customBurst.filter((res) => res.error?.code === -32025)).toHaveLength(4)
  })

  it('isolates honest subscribers from noisy principals and defers deliveries past per-principal execution budget', async () => {
    const eventType = defineMcpEvent({
      name: 'release.fair',
      payloadSchema: z.object({ version: z.string() }),
    })
    const secret = `whsec_${randomBytes(32).toString('base64')}`
    let emitStartedAt = 0
    let honestDeliveredAt = 0
    let noisyFetchAttempts = 0
    let failNoisy = true
    const deliveredOutcomes: Array<{ subscriptionId: string; outcome: string; reason?: string }> =
      []

    const fairFetch: typeof globalThis.fetch = async (input, init) => {
      const target =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const body = JSON.parse(String(init?.body ?? '{}')) as { type?: string; challenge?: string }
      if (body.type === 'verification') return Response.json({ challenge: body.challenge })
      if (target.includes('honest.example')) {
        honestDeliveredAt = performance.now()
        return new Response(null, { status: 204 })
      }
      noisyFetchAttempts++
      if (failNoisy) {
        await new Promise((resolve) => setTimeout(resolve, 35))
        return new Response('slow error', { status: 503 })
      }
      return new Response(null, { status: 204 })
    }

    const handler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        chatgpt: false,
        webhook: {
          storage: memoryStorage(),
          fetch: fairFetch,
          maxSubscriptionsPerPrincipal: 20,
          deliveryBudgetMsPerPrincipal: 60,
          principal: (event) => event.req.headers.get('x-user') ?? undefined,
        },
      },
      observers: [
        defineMcpObserver({
          name: 'delivery-budget-observer',
          delivery(d) {
            deliveredOutcomes.push({
              subscriptionId: d.subscriptionId,
              outcome: d.outcome,
              ...(d.reason ? { reason: d.reason } : {}),
            })
          },
        }),
      ],
    })

    // Register 12 slow failing callbacks for noisy principal BEFORE registering honest principal.
    for (let i = 0; i < 12; i++) {
      const res = await rpc(
        handler,
        'events/subscribe',
        {
          name: 'release.fair',
          delivery: { mode: 'webhook', url: `https://noisy.example/cb?i=${i}`, secret },
        },
        { headers: { 'x-user': 'noisy' } },
      )
      expect(res.result?.id).toMatch(/^sub_/)
    }
    const honestSub = await rpc(
      handler,
      'events/subscribe',
      {
        name: 'release.fair',
        delivery: { mode: 'webhook', url: 'https://honest.example/cb', secret },
      },
      { headers: { 'x-user': 'honest' } },
    )
    expect(honestSub.result?.id).toMatch(/^sub_/)

    emitStartedAt = performance.now()
    await eventType.emit({ eventId: 'evt-fair-1', data: { version: '5.0.0' } })
    const totalEmitMs = performance.now() - emitStartedAt

    // Honest subscriber is served immediately on its own lane without waiting behind noisy callbacks.
    expect(honestDeliveredAt - emitStartedAt).toBeLessThan(30)
    // Noisy principal stopped making outbound fetch calls once its 60ms budget elapsed.
    expect(noisyFetchAttempts).toBeLessThan(12)
    expect(totalEmitMs).toBeLessThan(180)
    expect(
      deliveredOutcomes.some((d) => d.outcome === 'retrying' && d.reason === 'budget_exceeded'),
    ).toBe(true)

    // Retry ticks also enforce the per-principal budget while noisy callbacks stay slow,
    // then drain all deferred deliveries once the endpoint recovers.
    const baseNow = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow + 120_000)
    try {
      const budgetedRetry = await handler.retryEvents()
      expect(budgetedRetry.retried).toBeGreaterThan(0)
      expect(budgetedRetry.retried).toBeLessThan(12)

      failNoisy = false
      nowSpy.mockReturnValue(baseNow + 600_000)
      const retried = await handler.retryEvents()
      expect(retried.delivered).toBe(12)
      expect(retried.failed).toBe(0)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('streams retries lazily by principal key, caps per-principal pending queues, and prunes expired pending records', async () => {
    const eventType = defineMcpEvent({
      name: 'release.pending.bounds',
      payloadSchema: z.object({ seq: z.number() }),
    })
    const secret = `whsec_${randomBytes(32).toString('base64')}`
    const base = memoryStorage()
    let pendingGetItemCalls = 0
    const storage: McpEventsStorage = {
      getItem: (key) => {
        if (key.includes('pending:')) pendingGetItemCalls++
        return base.getItem(key)
      },
      setItem: (key, value) => base.setItem(key, value),
      removeItem: (key) => base.removeItem(key),
      getKeys: (prefix) => base.getKeys(prefix),
    }

    let slowFail = false
    let retryFetchCalls = 0
    const boundedFetch: typeof globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { type?: string; challenge?: string }
      if (body.type === 'verification') return Response.json({ challenge: body.challenge })
      retryFetchCalls++
      if (slowFail) await new Promise((resolve) => setTimeout(resolve, 40))
      return new Response('unavailable', { status: 503 })
    }

    const handler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        chatgpt: false,
        webhook: {
          storage,
          fetch: boundedFetch,
          deliveryBudgetMsPerPrincipal: 50,
          principal: (event) => event.req.headers.get('x-user') ?? undefined,
        },
      },
    })

    const sub = await rpc(
      handler,
      'events/subscribe',
      {
        name: 'release.pending.bounds',
        delivery: { mode: 'webhook', url: 'https://backlog.example/cb', secret },
      },
      { headers: { 'x-user': 'backlog-user' } },
    )
    expect(sub.result?.id).toMatch(/^sub_/)

    // Emit 140 failing occurrences: per-principal pending queue caps at 128 records.
    for (let seq = 0; seq < 140; seq++) {
      await eventType.emit({ eventId: `evt-cap-${seq}`, data: { seq } })
    }
    const pendingKeysAfterEmit = await base.getKeys('pending:')
    expect(pendingKeysAfterEmit).toHaveLength(128)

    // During a budgeted retry tick, workers load bodies lazily and stop reading storage
    // once the principal's 50ms budget is exhausted (never preloading all 128 payloads).
    slowFail = true
    pendingGetItemCalls = 0
    const baseNow = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow + 120_000)
    try {
      const partial = await handler.retryEvents()
      expect(partial.retried).toBeGreaterThan(0)
      expect(partial.retried).toBeLessThan(10)
      expect(pendingGetItemCalls).toBeLessThan(20)

      // Once past the absolute 20-minute pending expiry, retryEvents() prunes all stale
      // records without issuing outbound fetch calls.
      retryFetchCalls = 0
      nowSpy.mockReturnValue(baseNow + 25 * 60 * 1000)
      const pruned = await handler.retryEvents()
      expect(pruned.retried).toBe(0)
      expect(retryFetchCalls).toBe(0)
      expect(await base.getKeys('pending:')).toEqual([])
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('uses direct subscription key lookup on subscribe and unsubscribe without scanning all keys', async () => {
    const eventType = defineMcpEvent({
      name: 'release.direct',
      payloadSchema: z.object({ version: z.string() }),
    })
    const base = memoryStorage()
    const scannedBases: string[] = []
    const storage: McpEventsStorage = {
      getItem: (key) => base.getItem(key),
      setItem: (key, value) => base.setItem(key, value),
      removeItem: (key) => base.removeItem(key),
      getKeys: (prefix) => {
        scannedBases.push(prefix)
        return base.getKeys(prefix)
      },
    }
    const receiver = createMockWebhookReceiver<{ version: string }>()
    const handler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        chatgpt: false,
        webhook: { storage, fetch: receiver.fetch, principal: () => 'owner' },
      },
    })

    await subscribeMcpEvent(handler, {
      name: 'release.direct',
      delivery: { mode: 'webhook', url: receiver.url, secret: receiver.secret },
    })
    await unsubscribeMcpEvent(handler, {
      name: 'release.direct',
      delivery: { mode: 'webhook', url: receiver.url },
    })

    expect(scannedBases.filter((prefix) => prefix.startsWith('subscriptions:'))).toEqual([])
  })

  it('serves mcpEventsRetryHandler with bearer auth, custom authorize, and retry summary', async () => {
    const retryEvents = vi.fn<
      () => Promise<{ retried: number; delivered: number; failed: number; expired: number }>
    >(async () => ({ retried: 2, delivered: 1, failed: 1, expired: 3 }))

    vi.stubEnv('CRON_SECRET', '')
    const defaultHandler = mcpEventsRetryHandler({ retryEvents })
    const missing = await defaultHandler(new H3Event(new Request('https://example.com/cron')))
    expect(missing.status).toBe(503)

    vi.stubEnv('CRON_SECRET', 'super-secret')
    const denied = await defaultHandler(
      new H3Event(
        new Request('https://example.com/cron', { headers: { authorization: 'Bearer wrong' } }),
      ),
    )
    expect(denied.status).toBe(401)

    const allowed = await defaultHandler(
      new H3Event(
        new Request('https://example.com/cron', {
          headers: { authorization: 'Bearer super-secret' },
        }),
      ),
    )
    expect(allowed.status).toBe(200)
    await expect(allowed.json()).resolves.toEqual({
      ok: true,
      retried: 2,
      delivered: 1,
      failed: 1,
      expired: 3,
    })

    // Custom authorize overrides CRON_SECRET.
    const customHandler = mcpEventsRetryHandler(
      { retryEvents },
      {
        authorize: (event) =>
          ('req' in event ? event.req.headers : event.headers).get('x-cron') === 'ok',
      },
    )
    const customDenied = await customHandler(new H3Event(new Request('https://example.com/cron')))
    expect(customDenied.status).toBe(401)
    const customOk = await customHandler(
      new H3Event(new Request('https://example.com/cron', { headers: { 'x-cron': 'ok' } })),
    )
    expect(customOk.status).toBe(200)
    expect(retryEvents).toHaveBeenCalledTimes(2)
  })

  it('warns once in production when webhook delivery falls back to in-memory storage', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const eventType = defineMcpEvent({
      name: 'release.warn',
      payloadSchema: z.object({ version: z.string() }),
    })

    vi.stubEnv('NODE_ENV', 'production')
    createMcpHandler({
      events: [eventType],
      eventsOptions: { webhook: true },
    })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('in-memory storage in production'))

    warn.mockClear()
    createMcpHandler({
      events: [eventType],
      eventsOptions: { webhook: { storage: memoryStorage() } },
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('rejects cache drivers at startup and non-listable custom storage on first subscribe', async () => {
    const eventType = defineMcpEvent({
      name: 'release.guarded',
      payloadSchema: z.object({ version: z.string() }),
    })

    for (const driverName of ['vercel-runtime-cache', 'lru-cache']) {
      const cacheStorage = Object.assign(memoryStorage(), {
        getMount: () => ({ driver: { name: driverName } }),
      })
      expect(() =>
        createMcpHandler({
          events: [eventType],
          eventsOptions: { webhook: { storage: cacheStorage } },
        }),
      ).toThrow(/WEBHOOK_STORAGE_UNSUPPORTED|cache driver/)
    }

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const nonListable: McpEventsStorage = {
      getItem: async () => null,
      setItem: async () => {},
      removeItem: async () => {},
      getKeys: async () => [],
    }
    const receiver = createMockWebhookReceiver<{ version: string }>({
      url: 'https://receiver.example/non-listable',
    })
    const handler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        webhook: {
          storage: nonListable,
          principal: () => 'user-1',
          fetch: receiver.fetch,
        },
      },
    })

    await expect(
      subscribeMcpEvent(handler, {
        name: 'release.guarded',
        delivery: { mode: 'webhook', url: receiver.url, secret: receiver.secret },
      }),
    ).rejects.toThrow()
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('getKeys()'))
  })

  it('supports the upstash storage preset over REST with dev fallback and prod fail-fast', async () => {
    const eventType = defineMcpEvent({
      name: 'release.upstash',
      payloadSchema: z.object({ version: z.string() }),
    })

    // In-memory Upstash REST emulator to verify GET / SET / UNLINK / multi-page SCAN.
    const store = new Map<string, string>()
    const zsets = new Map<string, Map<string, number>>()
    const authHeaders: string[] = []
    const upstashFetch: typeof globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!url.startsWith('https://upstash.example')) {
        throw new Error(`Unexpected fetch URL: ${url}`)
      }
      const headers = new Headers(init?.headers)
      authHeaders.push(headers.get('authorization') ?? '')
      const [cmd, ...args] = JSON.parse(String(init?.body)) as [string, ...(string | number)[]]
      if (cmd === 'SET') {
        store.set(String(args[0]), String(args[1]))
        return Response.json({ result: 'OK' })
      }
      if (cmd === 'GET') {
        return Response.json({ result: store.get(String(args[0])) ?? null })
      }
      if (cmd === 'UNLINK') {
        store.delete(String(args[0]))
        return Response.json({ result: 1 })
      }
      if (cmd === 'EVAL') {
        const script = String(args[0])
        const numKeys = Number(args[1])
        const keys = args.slice(2, 2 + numKeys).map(String)
        const argv = args.slice(2 + numKeys)
        const getZ = (key: string) => {
          let z = zsets.get(key)
          if (!z) {
            z = new Map()
            zsets.set(key, z)
          }
          return z
        }
        if (script.includes('ZCARD')) {
          const allZ = getZ(keys[0]!)
          const principalZ = getZ(keys[1]!)
          const subId = String(argv[0])
          const now = Number(argv[1])
          const expiresAt = Number(argv[2])
          const maxPerPrincipal = Number(argv[3])
          const maxTotal = Number(argv[4])
          for (const [m, s] of allZ.entries()) if (s <= now) allZ.delete(m)
          for (const [m, s] of principalZ.entries()) if (s <= now) principalZ.delete(m)
          if (allZ.has(subId)) {
            allZ.set(subId, expiresAt)
            principalZ.set(subId, expiresAt)
            return Response.json({ result: [0, 1] })
          }
          if (principalZ.size >= maxPerPrincipal) return Response.json({ result: [1, 0] })
          if (allZ.size >= maxTotal) return Response.json({ result: [2, 0] })
          allZ.set(subId, expiresAt)
          principalZ.set(subId, expiresAt)
          return Response.json({ result: [0, 0] })
        }
        if (script.includes('ZREM')) {
          const subId = String(argv[0])
          getZ(keys[0]!).delete(subId)
          getZ(keys[1]!).delete(subId)
          return Response.json({ result: 1 })
        }
        if (script.includes('ZADD')) {
          const subId = String(argv[0])
          const expiresAt = Number(argv[1])
          getZ(keys[0]!).set(subId, expiresAt)
          getZ(keys[1]!).set(subId, expiresAt)
          return Response.json({ result: 1 })
        }
      }
      if (cmd === 'SCAN') {
        const cursor = Number(args[0])
        const pattern = String(args[2])
        const prefix = pattern.replace(/\\([*?[\]\\])/g, '$1').replace(/\*$/, '')
        const matched = [...store.keys()].filter((key) => key.startsWith(prefix))
        // Return 1 key per page to exercise multi-page SCAN cursor iteration.
        const page = matched.slice(cursor, cursor + 1)
        const nextCursor = cursor + 1 < matched.length ? String(cursor + 1) : '0'
        return Response.json({ result: [nextCursor, page] })
      }
      return Response.json({ error: `Unknown command ${cmd}` }, { status: 400 })
    }

    vi.stubGlobal('fetch', upstashFetch)
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://upstash.example/')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'test-upstash-token')
    vi.stubEnv('NODE_ENV', 'production')

    const receiver = createMockWebhookReceiver<{ version: string }>({
      url: 'https://receiver.example/upstash',
    })
    const handler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        webhook: {
          storage: 'upstash',
          principal: () => 'user-upstash',
          fetch: receiver.fetch,
        },
      },
    })

    const sub = await subscribeMcpEvent(handler, {
      name: 'release.upstash',
      delivery: { mode: 'webhook', url: receiver.url, secret: receiver.secret },
    })
    expect(sub.id).toMatch(/^sub_/)
    expect(authHeaders[0]).toBe('Bearer test-upstash-token')
    // Keys are namespaced under `mcp-events:` in Redis to avoid collisions.
    expect([...store.keys()].every((key) => key.startsWith('mcp-events:'))).toBe(true)

    await eventType.emit({ eventId: 'evt-upstash-1', data: { version: '5.0.0' } })
    expect(receiver.deliveries.map((d) => ({ eventId: d.eventId, data: d.data }))).toEqual([
      { eventId: 'evt-upstash-1', data: { version: '5.0.0' } },
    ])

    // Atomic Redis/Upstash ZSET quota enforces per-principal limit and releases on unsubscribe.
    const receiver2 = createMockWebhookReceiver<{ version: string }>({
      url: 'https://receiver.example/upstash-2',
    })
    const cappedHandler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        chatgpt: false,
        webhook: {
          storage: 'upstash',
          prefix: 'capped',
          maxSubscriptions: 2,
          maxSubscriptionsPerPrincipal: 1,
          principal: () => 'user-upstash',
          fetch: (input, init) => {
            const url =
              typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
            return url === receiver2.url
              ? receiver2.fetch(input, init)
              : receiver.fetch(input, init)
          },
        },
      },
    })
    const firstCapped = await rpc(cappedHandler, 'events/subscribe', {
      name: 'release.upstash',
      delivery: { mode: 'webhook', url: receiver.url, secret: receiver.secret },
    })
    expect(firstCapped.result?.id).toMatch(/^sub_/)
    const secondCapped = await rpc(cappedHandler, 'events/subscribe', {
      name: 'release.upstash',
      delivery: {
        mode: 'webhook',
        url: receiver2.url,
        secret: receiver2.secret,
      },
    })
    expect(secondCapped.error?.code).toBe(-32025)
    await rpc(cappedHandler, 'events/unsubscribe', {
      name: 'release.upstash',
      delivery: { mode: 'webhook', url: receiver.url },
    })
    const afterUnsub = await rpc(cappedHandler, 'events/subscribe', {
      name: 'release.upstash',
      delivery: {
        mode: 'webhook',
        url: receiver2.url,
        secret: receiver2.secret,
      },
    })
    expect(afterUnsub.result?.id).toMatch(/^sub_/)

    // Missing env vars in production fail lazily on first storage call (not at startup).
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    vi.stubEnv('KV_REST_API_URL', '')
    vi.stubEnv('KV_REST_API_TOKEN', '')
    const missingProdHandler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        webhook: {
          storage: 'upstash',
          principal: () => 'user-upstash',
          fetch: receiver.fetch,
        },
      },
    })
    await expect(missingProdHandler.retryEvents()).rejects.toThrow(
      /WEBHOOK_STORAGE_UNSUPPORTED|UPSTASH_REDIS_REST_URL/,
    )

    // Missing env vars in development fall back to in-memory storage.
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('VERCEL', '')
    const devHandler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        webhook: {
          storage: 'upstash',
          principal: () => 'user-upstash-dev',
          fetch: receiver.fetch,
        },
      },
    })
    const devSub = await subscribeMcpEvent(devHandler, {
      name: 'release.upstash',
      delivery: { mode: 'webhook', url: receiver.url, secret: receiver.secret },
    })
    expect(devSub.id).toMatch(/^sub_/)
  })

  it('supports the redis storage preset with prod fail-fast, missing ioredis error, and dev fallback', async () => {
    const eventType = defineMcpEvent({
      name: 'release.redis',
      payloadSchema: z.object({ version: z.string() }),
    })
    const receiver = createMockWebhookReceiver<{ version: string }>({
      url: 'https://receiver.example/redis',
    })

    // Missing REDIS_URL / non-redis KV_URL in production fails on first storage call, not at handler creation.
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('REDIS_URL', '')
    vi.stubEnv('KV_URL', 'https://not-a-redis-url.example')
    const missingProd = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        webhook: { storage: 'redis', principal: () => 'user-redis', fetch: receiver.fetch },
      },
    })
    await expect(missingProd.retryEvents()).rejects.toThrow(/WEBHOOK_STORAGE_UNSUPPORTED|REDIS_URL/)

    // When REDIS_URL is set and `ioredis` is not installed, throw a clear config error.
    vi.stubEnv('REDIS_URL', 'redis://localhost:6379')
    const missingPkg = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        webhook: { storage: 'redis', principal: () => 'user-redis', fetch: receiver.fetch },
      },
    })
    await expect(missingPkg.retryEvents()).rejects.toThrow(/ioredis/)

    // In local dev without REDIS_URL, falls back to in-memory storage.
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('VERCEL', '')
    vi.stubEnv('REDIS_URL', '')
    vi.stubEnv('KV_URL', '')
    const devHandler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        webhook: { storage: 'redis', principal: () => 'user-redis-dev', fetch: receiver.fetch },
      },
    })
    const sub = await subscribeMcpEvent(devHandler, {
      name: 'release.redis',
      delivery: { mode: 'webhook', url: receiver.url, secret: receiver.secret },
    })
    expect(sub.id).toMatch(/^sub_/)
  })

  it('rejects hostnames that resolve to private or non-public addresses during verification and delivery', async () => {
    const secret = `whsec_${randomBytes(32).toString('base64')}`
    const badResolutions: Array<Array<{ address: string; family: number }>> = [
      [{ address: '127.0.0.1', family: 4 }],
      [{ address: '10.0.0.1', family: 4 }],
      [{ address: '169.254.169.254', family: 4 }],
      [{ address: '192.168.1.5', family: 4 }],
      [{ address: '::1', family: 6 }],
      [{ address: 'fc00::1', family: 6 }],
      [{ address: 'fe80::1%eth0', family: 6 }],
      [{ address: 'ff02::1', family: 6 }],
      [{ address: '::ffff:127.0.0.1', family: 6 }],
      [{ address: '::ffff:10.0.0.1', family: 6 }],
      [{ address: '64:ff9b::10.0.0.1', family: 6 }],
      // Mixed public + private DNS answer must also fail closed.
      [
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ],
    ]

    for (const addresses of badResolutions) {
      const send = createPinnedWebhookFetch(false, async () => addresses)
      const subscription = {
        id: 'sub_ssrf',
        url: 'https://internal.callback.example/hook',
        secret,
      }
      expect(await verifyCallback(send, subscription, false)).toBe('forbidden_destination')
      const delivery = await attemptDelivery(
        send,
        subscription,
        JSON.stringify({ type: 'event', eventId: 'evt-1', data: { ok: true } }),
        'msg_1',
        false,
      )
      expect(delivery).toEqual({ reason: 'forbidden_destination', final: true })
    }

    // Even with allowInsecureCallbacks, non-loopback private resolutions stay forbidden.
    const privateSend = createPinnedWebhookFetch(true, async () => [
      { address: '169.254.169.254', family: 4 },
    ])
    expect(
      await verifyCallback(
        privateSend,
        { id: 'sub_meta', url: 'http://metadata.example/hook', secret },
        true,
      ),
    ).toBe('forbidden_destination')
  })

  it('auto-serves events/poll from emit() with authorize, match, payload, intervalMs, and observers', async () => {
    const payloadCalls: string[] = []
    const observedOps: Array<{ method: string; name: string }> = []
    const releaseEvent = defineMcpEvent({
      name: 'release.published',
      inputSchema: z.object({ channel: z.enum(['stable', 'beta']).optional() }),
      payloadSchema: z.object({
        version: z.string(),
        channel: z.enum(['stable', 'beta']),
        visibleTo: z.string().optional(),
      }),
      authorize: (args, event) =>
        args.channel !== 'beta' || event.context.oauth?.sub === 'beta-tester',
      match: (args, occurrence) => !args.channel || occurrence.data.channel === args.channel,
      payload: (occurrence, subscriber) => {
        payloadCalls.push(`${subscriber.principal}:${occurrence.eventId}`)
        if (occurrence.data.version === 'secret') return null
        return { ...occurrence.data, visibleTo: subscriber.principal || 'anon' }
      },
    })
    const customIntervalEvent = defineMcpEvent({
      name: 'release.fast',
      pollIntervalMs: 5_000,
      payloadSchema: z.object({ ok: z.boolean() }),
    })
    const customCheckEvent = defineMcpEvent({
      name: 'release.custom',
      payloadSchema: z.object({ ok: z.boolean() }),
      check: () => ({ events: [], cursor: 'custom-cursor' }),
    })

    const handler = createMcpHandler({
      events: [releaseEvent, customIntervalEvent, customCheckEvent],
      eventsOptions: {
        poll: { intervalMs: 12_000, maxEntries: 50 },
      },
      observers: [
        {
          name: 'test-poll-observer',
          operation(info) {
            observedOps.push({ method: info.method, name: info.name })
          },
        },
      ],
    })

    const listed = await listMcpEvents(handler)
    expect(listed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'release.published', delivery: ['poll'] }),
        expect.objectContaining({ name: 'release.fast', delivery: ['poll'] }),
        expect.objectContaining({ name: 'release.custom', delivery: ['poll'] }),
      ]),
    )

    // Initial poll gets head cursor + poll.intervalMs default; explicit per-event pollIntervalMs wins.
    const start = await pollMcpEvent(handler, { name: 'release.published' })
    expect(start).toMatchObject({
      resultType: 'complete',
      events: [],
      cursor: '0',
      truncated: false,
      hasMore: false,
      nextPollMs: 12_000,
    })
    const fast = await pollMcpEvent(handler, { name: 'release.fast' })
    expect(fast.nextPollMs).toBe(5_000)

    // Custom check() is preserved and not shadowed by auto-poll.
    const custom = await pollMcpEvent(handler, { name: 'release.custom' })
    expect(custom.cursor).toBe('custom-cursor')

    // authorize() is enforced on auto-poll.
    const denied = await rpc(handler, 'events/poll', {
      name: 'release.published',
      arguments: { channel: 'beta' },
    })
    expect(denied.error?.code).toBe(-32024)

    await releaseEvent.emit([
      { eventId: 'rel-1', data: { version: '5.0.0', channel: 'stable' } },
      { eventId: 'rel-2', data: { version: '5.1.0-beta', channel: 'beta' } },
      { eventId: 'rel-3', data: { version: 'secret', channel: 'stable' } },
    ])

    const polled = await pollMcpEvent(handler, {
      name: 'release.published',
      arguments: { channel: 'stable' },
      cursor: '0',
    })
    expect(polled.cursor).toBe('3')
    expect(polled.events).toEqual([
      expect.objectContaining({
        eventId: 'rel-1',
        name: 'release.published',
        data: { version: '5.0.0', channel: 'stable', visibleTo: 'anon' },
      }),
    ])
    expect(payloadCalls).toEqual([':rel-1', ':rel-3'])
    expect(observedOps).toContainEqual({ method: 'events/poll', name: 'release.published' })
  })

  it('supports dynamic pollIntervalMs per caller, endpoint poll.intervalMs callback, and check() nextPollMs override', async () => {
    const perEventCalls = vi.fn<
      (args: { priority?: 'normal' | 'high' }, event: H3Event) => Promise<number>
    >(async (args, event) => {
      const plan = event.req.headers.get('x-plan')
      if (plan === 'pro') return args.priority === 'high' ? 10_000 : 60_000
      return 3_600_000
    })
    const endpointFallbackCalls = vi.fn<
      (event: H3Event, ctx: { name: string; arguments: unknown }) => number
    >((event, ctx) =>
      event.req.headers.get('x-plan') === 'pro'
        ? ctx.name === 'release.default'
          ? 30_000
          : 45_000
        : 1_800_000,
    )
    const overriddenCallback = vi.fn<() => number>(() => 99_000)

    const tieredEvent = defineMcpEvent({
      name: 'release.tiered',
      inputSchema: z.object({ priority: z.enum(['normal', 'high']).optional() }),
      payloadSchema: z.object({ version: z.string() }),
      authorize: (_args, event) => event.req.headers.get('x-plan') !== 'blocked',
      pollIntervalMs: perEventCalls,
    })
    const defaultEvent = defineMcpEvent({
      name: 'release.default',
      inputSchema: z.object({ channel: z.string().optional() }),
      payloadSchema: z.object({ version: z.string() }),
    })
    const dynamicCheckEvent = defineMcpEvent({
      name: 'release.backoff',
      inputSchema: z.object({ busy: z.boolean().optional() }),
      payloadSchema: z.object({ ok: z.boolean() }),
      pollIntervalMs: overriddenCallback,
      check: (args) => ({
        events: [],
        cursor: 'c-1',
        ...(args.busy ? { nextPollMs: 5_000.6 } : {}),
      }),
    })

    const handler = createMcpHandler({
      events: [tieredEvent, defaultEvent, dynamicCheckEvent],
      eventsOptions: {
        poll: { intervalMs: endpointFallbackCalls },
      },
    })

    // Unauthorized caller fails authorize() before pollIntervalMs() runs.
    const blocked = await rpc(
      handler,
      'events/poll',
      { name: 'release.tiered' },
      { headers: { 'x-plan': 'blocked' } },
    )
    expect(blocked.error?.code).toBe(-32024)
    expect(perEventCalls).not.toHaveBeenCalled()

    // Per-event dynamic pollIntervalMs adapts to caller plan and validated arguments.
    const freeTier = await pollMcpEvent(
      handler,
      { name: 'release.tiered', arguments: { priority: 'normal' } },
      { headers: { 'x-plan': 'free' } },
    )
    expect(freeTier.nextPollMs).toBe(3_600_000)

    const proHigh = await pollMcpEvent(
      handler,
      { name: 'release.tiered', arguments: { priority: 'high' } },
      { headers: { 'x-plan': 'pro' } },
    )
    expect(proHigh.nextPollMs).toBe(10_000)
    expect(endpointFallbackCalls).not.toHaveBeenCalled()

    // Events without pollIntervalMs inherit endpoint poll.intervalMs(event, { name, arguments }).
    const freeDefault = await pollMcpEvent(
      handler,
      { name: 'release.default', arguments: { channel: 'stable' } },
      { headers: { 'x-plan': 'free' } },
    )
    expect(freeDefault.nextPollMs).toBe(1_800_000)

    const proDefault = await pollMcpEvent(
      handler,
      { name: 'release.default', arguments: { channel: 'stable' } },
      { headers: { 'x-plan': 'pro' } },
    )
    expect(proDefault.nextPollMs).toBe(30_000)
    expect(endpointFallbackCalls).toHaveBeenLastCalledWith(expect.anything(), {
      name: 'release.default',
      arguments: { channel: 'stable' },
    })

    // check() nextPollMs overrides pollIntervalMs without invoking the callback, and rounds fractions.
    const busy = await pollMcpEvent(handler, {
      name: 'release.backoff',
      arguments: { busy: true },
    })
    expect(busy.nextPollMs).toBe(5_001)
    expect(overriddenCallback).not.toHaveBeenCalled()

    // When check() omits nextPollMs, the event's pollIntervalMs callback runs.
    const idle = await pollMcpEvent(handler, {
      name: 'release.backoff',
      arguments: { busy: false },
    })
    expect(idle.nextPollMs).toBe(99_000)
    expect(overriddenCallback).toHaveBeenCalledTimes(1)
  })

  it('rejects non-positive or non-finite nextPollMs values from dynamic resolvers and check()', async () => {
    for (const bad of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      const badResolver = defineMcpEvent({
        name: 'release.bad-resolver',
        payloadSchema: z.object({ ok: z.boolean() }),
        pollIntervalMs: () => bad,
      })
      const badCheck = defineMcpEvent({
        name: 'release.bad-check',
        payloadSchema: z.object({ ok: z.boolean() }),
        check: () => ({ events: [], cursor: 'c-1', nextPollMs: bad }),
      })
      const handler = createMcpHandler({
        events: [badResolver, badCheck],
        eventsOptions: { poll: true },
      })
      expect(
        (await rpc(handler, 'events/poll', { name: 'release.bad-resolver' })).error?.code,
      ).toBe(-32603)
      expect((await rpc(handler, 'events/poll', { name: 'release.bad-check' })).error?.code).toBe(
        -32603,
      )
    }
  })

  it('shares eventsOptions.storage across poll, webhook, and stream, and isolates poll-log failures', async () => {
    const sharedMap = new Map<string, unknown>()
    const sharedStorage: McpEventsStorage = {
      getItem: (key) => sharedMap.get(key) ?? null,
      setItem: (key, value) => {
        sharedMap.set(key, value)
      },
      removeItem: (key) => {
        sharedMap.delete(key)
      },
      getKeys: (base) => [...sharedMap.keys()].filter((key) => key.startsWith(base)),
    }

    let payloadRuns = 0
    const eventType = defineMcpEvent({
      name: 'blog.published',
      inputSchema: z.object({ tag: z.string().optional() }),
      payloadSchema: z.object({
        slug: z.string(),
        tag: z.string(),
        projected: z.boolean().optional(),
      }),
      match: (args, occurrence) => !args.tag || occurrence.data.tag === args.tag,
      payload: (occurrence) => {
        payloadRuns++
        return { ...occurrence.data, projected: true }
      },
    })

    const receiver = createMockWebhookReceiver<{ slug: string; tag: string; projected?: boolean }>({
      url: 'https://receiver.example/shared',
    })
    const handler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        storage: sharedStorage,
        poll: true,
        stream: true,
        webhook: {
          principal: () => 'user-shared',
          fetch: receiver.fetch,
        },
      },
    })

    const sub = await subscribeMcpEvent(handler, {
      name: 'blog.published',
      arguments: { tag: 'release' },
      delivery: { mode: 'webhook', url: receiver.url, secret: receiver.secret },
    })
    expect(sub.cursor).toBe('0')

    await eventType.emit([
      { eventId: 'post-1', data: { slug: 'nuxt-5', tag: 'release' } },
      { eventId: 'post-2', data: { slug: 'tips', tag: 'guide' } },
    ])

    // Both webhook subscription and auto-poll log landed in the single shared storage.
    expect([...sharedMap.keys()].some((k) => k.startsWith('subscriptions:'))).toBe(true)
    expect([...sharedMap.keys()].some((k) => k.startsWith('event-log:blog.published:'))).toBe(true)

    // Webhook delivery received the cursor stamped by auto-poll.
    expect(receiver.deliveries).toHaveLength(1)
    expect(receiver.deliveries[0]).toMatchObject({
      eventId: 'post-1',
      cursor: '1',
      data: { slug: 'nuxt-5', tag: 'release', projected: true },
    })

    // A new webhook subscriber replaying from cursor '0' runs `payload` exactly once per replayed item.
    payloadRuns = 0
    const replayReceiver = createMockWebhookReceiver<{
      slug: string
      tag: string
      projected?: boolean
    }>({
      url: 'https://receiver.example/shared-replay',
    })
    const replayHandler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        storage: sharedStorage,
        poll: true,
        webhook: {
          principal: () => 'user-shared-replay',
          fetch: replayReceiver.fetch,
        },
      },
    })
    await subscribeMcpEvent(replayHandler, {
      name: 'blog.published',
      arguments: { tag: 'release' },
      cursor: '0',
      delivery: { mode: 'webhook', url: replayReceiver.url, secret: replayReceiver.secret },
    })
    expect(replayReceiver.deliveries).toHaveLength(1)
    expect(payloadRuns).toBe(1)

    // Poll-log write failures never break webhook delivery.
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const isolatedEvent = defineMcpEvent({
      name: 'blog.isolated',
      payloadSchema: z.object({ slug: z.string() }),
    })
    const brokenLogStorage: McpEventsStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('Redis write failed')
      },
      removeItem: () => {},
      getKeys: () => [],
    }
    const isoReceiver = createMockWebhookReceiver<{ slug: string }>({
      url: 'https://receiver.example/isolated',
    })
    const isoHandler = createMcpHandler({
      events: [isolatedEvent],
      eventsOptions: {
        poll: { storage: brokenLogStorage },
        webhook: {
          principal: () => 'user-iso',
          fetch: isoReceiver.fetch,
        },
      },
    })
    await subscribeMcpEvent(isoHandler, {
      name: 'blog.isolated',
      delivery: { mode: 'webhook', url: isoReceiver.url, secret: isoReceiver.secret },
    })
    await isolatedEvent.emit({ eventId: 'iso-1', data: { slug: 'still-delivered' } })
    expect(isoReceiver.deliveries).toHaveLength(1)
    expect(isoReceiver.deliveries[0]?.data).toEqual({ slug: 'still-delivered' })
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('uses atomic Lua EVAL + MGET/HMGET/UNLINK in createMcpEventLog({ storage: "upstash" })', async () => {
    const strings = new Map<string, string>()
    const hashes = new Map<string, Map<string, string>>()
    const commands: string[] = []
    const evalKeys: string[][] = []

    const getHash = (key: string) => {
      let map = hashes.get(key)
      if (!map) {
        map = new Map()
        hashes.set(key, map)
      }
      return map
    }

    const upstashAtomicFetch: typeof globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!url.startsWith('https://upstash-log.example')) {
        throw new Error(`Unexpected fetch URL: ${url}`)
      }
      const [cmd, ...args] = JSON.parse(String(init?.body)) as [string, ...(string | number)[]]
      commands.push(cmd)

      if (cmd === 'EVAL') {
        const numKeys = Number(args[1])
        const keys = args.slice(2, 2 + numKeys).map(String)
        const argv = args.slice(2 + numKeys).map(String)
        evalKeys.push(keys)
        const [seqKey, trimmedKey, dataKey, idsKey, seqIdsKey] = keys as [
          string,
          string,
          string,
          string,
          string,
        ]
        const [eventId, rawJson, maxEntriesRaw] = argv as [string, string, string]
        const ids = getHash(idsKey)
        const data = getHash(dataKey)
        const seqIds = getHash(seqIdsKey)

        const existingSeq = ids.get(eventId)
        if (existingSeq && data.has(existingSeq)) {
          return Response.json({ result: [existingSeq, data.get(existingSeq)] })
        }

        const seq = Number.parseInt(strings.get(seqKey) ?? '0', 10) + 1
        const seqStr = String(seq)
        strings.set(seqKey, seqStr)
        data.set(seqStr, rawJson)
        ids.set(eventId, seqStr)
        seqIds.set(seqStr, eventId)

        const maxEntries = Number.parseInt(maxEntriesRaw, 10)
        if (maxEntries > 0) {
          const trimTo = seq - maxEntries
          const trimmed = Number.parseInt(strings.get(trimmedKey) ?? '0', 10)
          if (trimTo > trimmed) {
            for (let s = trimmed + 1; s <= trimTo; s++) {
              const oldSeq = String(s)
              const oldId = seqIds.get(oldSeq)
              if (oldId) {
                ids.delete(oldId)
                seqIds.delete(oldSeq)
              }
              data.delete(oldSeq)
            }
            strings.set(trimmedKey, String(trimTo))
          }
        }
        return Response.json({ result: [seqStr, rawJson] })
      }

      if (cmd === 'MGET') {
        return Response.json({ result: args.map((k) => strings.get(String(k)) ?? null) })
      }

      if (cmd === 'HMGET') {
        const hash = hashes.get(String(args[0]))
        return Response.json({
          result: args.slice(1).map((f) => hash?.get(String(f)) ?? null),
        })
      }

      if (cmd === 'UNLINK') {
        for (const k of args.map(String)) {
          strings.delete(k)
          hashes.delete(k)
        }
        return Response.json({ result: args.length })
      }

      return Response.json({ error: `Unexpected command ${cmd}` }, { status: 400 })
    }

    vi.stubGlobal('fetch', upstashAtomicFetch)
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://upstash-log.example')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'atomic-token')
    vi.stubEnv('NODE_ENV', 'production')

    const log = createMcpEventLog<{ tags: string[]; title: string }>({
      storage: 'upstash',
      prefix: 'nuxt:blog',
      maxEntries: 2,
    })

    // Concurrent appends allocate distinct monotonic cursors via single EVAL per append.
    const [r1, r2, r3] = await Promise.all([
      log.append({ eventId: 'e1', data: { tags: [], title: 'First — 🚀' } }),
      log.append({ eventId: 'e2', data: { tags: ['nuxt'], title: 'Second' } }),
      log.append({ eventId: 'e3', data: { tags: ['release'], title: 'Third' } }),
    ])
    expect([r1.cursor, r2.cursor, r3.cursor]).toEqual(['1', '2', '3'])
    // Empty arrays and Unicode survive verbatim (never mangled by Lua cjson).
    expect(r1.data).toEqual({ tags: [], title: 'First — 🚀' })
    // All 5 keys share one Redis Cluster hash tag.
    expect(evalKeys[0]).toEqual([
      '{mcp-events:nuxt:blog}:seq',
      '{mcp-events:nuxt:blog}:trimmed',
      '{mcp-events:nuxt:blog}:data',
      '{mcp-events:nuxt:blog}:ids',
      '{mcp-events:nuxt:blog}:seq-ids',
    ])

    // Duplicate eventId returns the previously recorded occurrence without incrementing seq.
    const dup = await log.append({ eventId: 'e2', data: { tags: ['changed'], title: 'Dup' } })
    expect(dup.cursor).toBe('2')
    expect(dup.data).toEqual({ tags: ['nuxt'], title: 'Second' })

    // Cursor null issues only MGET (zero HMGET calls).
    commands.length = 0
    const head = await log.poll({ cursor: null })
    expect(head).toEqual({ events: [], cursor: '3' })
    expect(commands).toEqual(['MGET'])

    // Idle poll at head issues only MGET (zero HMGET calls).
    commands.length = 0
    const idle = await log.poll({ cursor: '3' })
    expect(idle).toEqual({ events: [], cursor: '3' })
    expect(commands).toEqual(['MGET'])

    // Stale cursor (trimmed past maxEntries: 2) returns truncated: true and fetches only live entries.
    commands.length = 0
    const trimmed = await log.poll({ cursor: '0' })
    expect(trimmed.truncated).toBe(true)
    expect(trimmed.cursor).toBe('3')
    expect(trimmed.events.map((e) => e.eventId)).toEqual(['e2', 'e3'])
    expect(commands).toEqual(['MGET', 'HMGET'])

    // clear() unlinks all 5 keys in one command.
    commands.length = 0
    await log.clear()
    expect(commands).toEqual(['UNLINK'])
    expect(await log.poll({ cursor: null })).toEqual({ events: [], cursor: '0' })

    // Production without credentials fails lazily on first log call.
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    vi.stubEnv('KV_REST_API_URL', '')
    vi.stubEnv('KV_REST_API_TOKEN', '')
    const missingProdLog = createMcpEventLog({ storage: 'upstash', prefix: 'missing' })
    await expect(missingProdLog.poll({ cursor: null })).rejects.toThrow(
      /WEBHOOK_STORAGE_UNSUPPORTED|UPSTASH_REDIS_REST_URL/,
    )
  })

  it('falls back to in-memory storage under NODE_ENV=test even when Upstash or Redis env vars exist', async () => {
    const fetchSpy = vi.fn<typeof globalThis.fetch>(async () => {
      throw new Error('Test runtime must not contact external Redis/Upstash')
    })
    vi.stubGlobal('fetch', fetchSpy)
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('VERCEL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://should-never-be-called.upstash.io')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'secret-token')
    vi.stubEnv('REDIS_URL', 'redis://should-never-be-called:6379')

    const log = createMcpEventLog<{ v: number }>({ storage: 'upstash', prefix: 'test-safe' })
    await log.append({ eventId: 't1', data: { v: 1 } })
    const logPolled = await log.poll({ cursor: '0' })
    expect(logPolled.events).toHaveLength(1)

    const eventType = defineMcpEvent({
      name: 'test.safe',
      payloadSchema: z.object({ ok: z.boolean() }),
    })
    const receiver = createMockWebhookReceiver<{ ok: boolean }>({
      url: 'https://receiver.example/test-safe',
    })
    const handler = createMcpHandler({
      events: [eventType],
      eventsOptions: {
        storage: 'upstash',
        poll: true,
        webhook: { principal: () => 'u1', fetch: receiver.fetch },
      },
    })
    await subscribeMcpEvent(handler, {
      name: 'test.safe',
      delivery: { mode: 'webhook', url: receiver.url, secret: receiver.secret },
    })
    await eventType.emit({ eventId: 'ts-1', data: { ok: true } })
    const polled = await pollMcpEvent(handler, { name: 'test.safe', cursor: '0' })
    expect(polled.events).toHaveLength(1)
    expect(receiver.deliveries).toHaveLength(1)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('isolates implicit auto-enabled webhook subscriptions across endpoints sharing eventsOptions.storage', async () => {
    const shared = memoryStorage()
    const queriedBases: string[] = []
    const trackedShared: McpEventsStorage = {
      getItem: (key) => shared.getItem(key),
      setItem: (key, value) => shared.setItem(key, value),
      removeItem: (key) => shared.removeItem(key),
      getKeys: (base) => {
        queriedBases.push(base)
        return shared.getKeys(base)
      },
    }
    const customerEvent = defineMcpEvent({
      name: 'ticket.updated',
      payloadSchema: z.object({ ticketId: z.string(), secret: z.string() }),
    })
    const adminEvent = defineMcpEvent({
      name: 'ticket.updated',
      payloadSchema: z.object({ ticketId: z.string(), secret: z.string() }),
    })

    // 1. Implicit autoWebhook (`webhook` omitted, only `prefix` + `storage` set):
    //    each endpoint namespaces its own keys and never scans the other endpoint's subscriptions.
    const implicitCustomer = createMcpHandler({
      events: [customerEvent],
      eventsOptions: { prefix: 'mcp', storage: trackedShared },
    })
    const implicitAdmin = createMcpHandler({
      events: [adminEvent],
      eventsOptions: { prefix: 'admin-mcp', storage: trackedShared },
    })
    expect(implicitCustomer.definitions).toHaveLength(1)
    expect(implicitAdmin.definitions).toHaveLength(1)

    await shared.setItem('mcp:subscriptions:ticket.updated:sub_cust', {
      id: 'sub_cust',
      principal: 'cust-1',
      name: 'ticket.updated',
      arguments: null,
      url: 'https://customer.example/hook',
      secret: `whsec_${randomBytes(32).toString('base64')}`,
      expiresAt: Date.now() + 60_000,
      cursor: null,
      latest: null,
      shapes: {
        input: { required: [], types: {} },
        payload: { required: [], types: {} },
      },
    })

    // Admin emit must only query `admin-mcp:subscriptions:ticket.updated:` and never touch `mcp:`.
    queriedBases.length = 0
    await adminEvent.emit({
      eventId: 'adm-implicit-1',
      data: { ticketId: 'T-99', secret: 'admin-only' },
    })
    expect(queriedBases).toEqual(['admin-mcp:subscriptions:ticket.updated:'])

    // 2. Full subscribe + emit isolation when inheriting `eventsOptions.prefix` without `webhook.prefix`.
    const isolatedStorage = memoryStorage()
    const customerEvent2 = defineMcpEvent({
      name: 'ticket.updated',
      payloadSchema: z.object({ ticketId: z.string(), secret: z.string() }),
    })
    const adminEvent2 = defineMcpEvent({
      name: 'ticket.updated',
      payloadSchema: z.object({ ticketId: z.string(), secret: z.string() }),
    })
    const customerReceiver = createMockWebhookReceiver<{ ticketId: string; secret: string }>({
      url: 'https://customer.example/hook',
    })
    const adminReceiver = createMockWebhookReceiver<{ ticketId: string; secret: string }>({
      url: 'https://admin.example/hook',
    })

    const customerHandler = createMcpHandler({
      auth: { validate: ({ token }) => (token === 'customer-token' ? { sub: 'cust-1' } : false) },
      events: [customerEvent2],
      eventsOptions: {
        prefix: 'mcp',
        storage: isolatedStorage,
        webhook: { fetch: customerReceiver.fetch },
      },
    })
    const adminHandler = createMcpHandler({
      auth: { validate: ({ token }) => (token === 'admin-token' ? { sub: 'admin-1' } : false) },
      events: [adminEvent2],
      eventsOptions: {
        prefix: 'admin-mcp',
        storage: isolatedStorage,
        webhook: { fetch: adminReceiver.fetch },
      },
    })

    await subscribeMcpEvent(
      customerHandler,
      {
        name: 'ticket.updated',
        delivery: {
          mode: 'webhook',
          url: customerReceiver.url,
          secret: customerReceiver.secret,
        },
      },
      { headers: { authorization: 'Bearer customer-token' } },
    )
    await subscribeMcpEvent(
      adminHandler,
      {
        name: 'ticket.updated',
        delivery: {
          mode: 'webhook',
          url: adminReceiver.url,
          secret: adminReceiver.secret,
        },
      },
      { headers: { authorization: 'Bearer admin-token' } },
    )

    // Protected admin emission must never leak to the customer endpoint's subscriber.
    await adminEvent2.emit({
      eventId: 'adm-1',
      data: { ticketId: 'T-99', secret: 'admin-only' },
    })
    expect(customerReceiver.deliveries).toEqual([])
    expect(adminReceiver.deliveries.map((d) => d.data)).toEqual([
      { ticketId: 'T-99', secret: 'admin-only' },
    ])

    // Customer emission reaches only the customer subscriber.
    await customerEvent2.emit({
      eventId: 'cust-1',
      data: { ticketId: 'T-1', secret: 'customer-visible' },
    })
    expect(customerReceiver.deliveries.map((d) => d.data)).toEqual([
      { ticketId: 'T-1', secret: 'customer-visible' },
    ])
    expect(adminReceiver.deliveries).toHaveLength(1)

    // Passing `prefix` does not force webhooks on when `webhook: false`.
    expect(() =>
      createMcpHandler({
        events: [customerEvent2],
        eventsOptions: { prefix: 'mcp', storage: isolatedStorage, webhook: false },
      }),
    ).toThrow(/event_not_deliverable/i)
  })

  it('pins the resolved IP while preserving the Host header for verification and delivery', async () => {
    const secret = `whsec_${randomBytes(32).toString('base64')}`
    const seenHosts: string[] = []
    const receivedBodies: string[] = []
    const server = createServer((req, res) => {
      seenHosts.push(req.headers.host ?? '')
      let raw = ''
      req.setEncoding('utf8')
      req.on('data', (chunk) => {
        raw += chunk
      })
      req.on('end', () => {
        receivedBodies.push(raw)
        const parsed = JSON.parse(raw) as { type?: string; challenge?: string }
        if (parsed.type === 'verification') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ challenge: parsed.challenge }))
          return
        }
        res.writeHead(204)
        res.end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0

    try {
      const lookup = vi.fn(async () => [{ address: '127.0.0.1', family: 4 }])
      const send = createPinnedWebhookFetch(true, lookup)
      const subscription = {
        id: 'sub_pinned',
        url: `http://pinned-hook.example:${port}/webhook`,
        secret,
      }

      expect(await verifyCallback(send, subscription, true)).toBeUndefined()
      const delivery = await attemptDelivery(
        send,
        subscription,
        JSON.stringify({ type: 'event', eventId: 'evt-pinned', data: { ok: true } }),
        'msg_pinned',
        true,
      )
      expect(delivery).toEqual({ status: 204, final: true })
      expect(lookup).toHaveBeenCalledTimes(2)
      expect(seenHosts).toEqual([`pinned-hook.example:${port}`, `pinned-hook.example:${port}`])
      expect(receivedBodies).toHaveLength(2)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('rejects out-of-range callback HTTP statuses cleanly without throwing from response listeners', async () => {
    const secret = `whsec_${randomBytes(32).toString('base64')}`
    for (const badStatus of [600, 777, 199]) {
      const tcpServer = createTcpServer((socket) => {
        socket.once('data', () => {
          socket.end(
            `HTTP/1.1 ${badStatus} Weird\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok`,
          )
        })
      })
      await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', resolve))
      const addr = tcpServer.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0

      try {
        const send = createPinnedWebhookFetch(true, async () => [
          { address: '127.0.0.1', family: 4 },
        ])
        const subscription = {
          id: `sub_bad_${badStatus}`,
          url: `http://bad-status.example:${port}/webhook`,
          secret,
        }
        expect(await verifyCallback(send, subscription, true)).toBe('connection_refused')
        const delivery = await attemptDelivery(
          send,
          subscription,
          JSON.stringify({ type: 'event', eventId: `evt-${badStatus}`, data: { ok: true } }),
          `msg_${badStatus}`,
          true,
        )
        expect(delivery).toEqual({ reason: 'connection_refused', final: false })
      } finally {
        await new Promise<void>((resolve) => tcpServer.close(() => resolve()))
      }
    }
  })
})
