import { describe, expect, it } from 'vitest'
import { Client, ProtocolError, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension, EventsError } from '@modelcontextprotocol/client/ext/events'
import { z } from 'zod'
import { createMcpHandler, defineMcpEvent } from '../src/runtime/index.ts'
import type { McpHandler, McpHandlerOptions } from '../src/runtime/index.ts'
import { mcpRequest } from './helpers/request.ts'

// The official SDK 2.6.0 Events client against the toolkit, in its default ChatGPT-compatible
// configuration. The `sdk` Vitest project reruns this file on the SDK engine.

type ExtensionOptions = ConstructorParameters<typeof EventsClientExtension>[0]

async function connect(handler: McpHandler, options?: ExtensionOptions) {
  const events = new EventsClientExtension(options)
  const client = new Client(
    { name: 'events-probe', version: '1.0.0' },
    { versionNegotiation: { mode: 'auto' }, extensions: [events] },
  )
  const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  })
  await client.connect(transport)
  return { client, events }
}

function within<T>(promise: Promise<T>, ms = 5000): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`No answer within ${ms} ms`)), ms),
    ),
  ])
}

const payloadSchema = z.object({ n: z.number() })

describe('MCP Events with the SDK 2.6.0 client', () => {
  it('polls a check event type, and ends the loop with forbidden once access is revoked', async () => {
    let allowed = true
    let head = 0
    const counter = defineMcpEvent({
      name: 'counter.ticked',
      payloadSchema,
      pollIntervalMs: 50,
      authorize: () => allowed,
      check: (_args, { cursor }) => {
        if (cursor === null) return { events: [], cursor: String(head) }
        const from = Number(cursor)
        return {
          events: Array.from({ length: head - from }, (_, i) => ({
            eventId: `t${from + i}`,
            data: { n: from + i },
          })),
          cursor: String(head),
        }
      },
    })
    const { client, events } = await connect(createMcpHandler({ events: [counter] }))
    expect(events.supported).toBe(true)
    expect((await events.list()).events).toEqual([
      expect.objectContaining({ name: 'counter.ticked', delivery: ['poll'] }),
    ])

    const subscription = await events.subscribe({ name: 'counter.ticked', arguments: {} })
    expect(subscription.deliveryMode).toBe('poll')
    const loop = subscription[Symbol.asyncIterator]()
    head = 1
    expect((await within(loop.next())).value).toMatchObject({ eventId: 't0', data: { n: 0 } })

    allowed = false
    const ended = await within(loop.next()).catch((error: unknown) => error)
    expect(ended).toBeInstanceOf(EventsError)
    expect(ended).toMatchObject({ kind: 'forbidden', code: -32024 })
    await client.close()
  })

  it('streams an emitted event by push, and ends the loop with forbidden on terminate', async () => {
    const pushed = defineMcpEvent({ name: 'build.pushed', payloadSchema })
    const handler = createMcpHandler({
      events: [pushed],
      eventsOptions: { stream: { principal: () => 'user-1' } },
    })
    const { client, events } = await connect(handler)
    const subscription = await within(events.subscribe({ name: 'build.pushed', arguments: {} }))
    expect(subscription.deliveryMode).toBe('push')
    const loop = subscription[Symbol.asyncIterator]()

    const next = loop.next()
    await pushed.emit({ eventId: 'p1', data: { n: 1 } })
    expect((await within(next)).value).toMatchObject({ eventId: 'p1', data: { n: 1 } })

    const ended = within(loop.next()).catch((error: unknown) => error)
    await pushed.terminate({ principal: 'user-1' })
    expect(await ended).toMatchObject({ kind: 'forbidden', code: -32024 })
    await client.close()
  })

  it('delivers by webhook to the client receiver, with a webhook-id per subscription', async () => {
    const deploy = defineMcpEvent({ name: 'deploy.finished', payloadSchema })
    const receivers = new Map<string, (request: Request) => Promise<Response>>()
    const webhookIds: string[] = []
    const handler = createMcpHandler({
      events: [deploy],
      eventsOptions: {
        webhook: {
          principal: () => 'user-1',
          fetch: async (url, init) => {
            const request = new Request(url, init)
            const body = JSON.parse(await request.clone().text()) as { type?: string }
            if (body.type === undefined) webhookIds.push(request.headers.get('webhook-id')!)
            return receivers.get(String(url))!(request)
          },
        },
      },
    })

    const loops = []
    const clients = []
    for (const url of ['https://hooks.example.com/a', 'https://hooks.example.com/b']) {
      const { client, events } = await connect(handler, { webhook: { url } })
      receivers.set(url, events.createWebhookHandler())
      const subscription = await within(
        events.subscribe({ name: 'deploy.finished', arguments: {} }),
      )
      expect(subscription.deliveryMode).toBe('webhook')
      loops.push(subscription[Symbol.asyncIterator]())
      clients.push(client)
    }

    await deploy.emit({ eventId: 'd1', data: { n: 1 } })
    for (const loop of loops)
      expect((await within(loop.next())).value).toMatchObject({ eventId: 'd1', data: { n: 1 } })
    // A receiver deduplicates on webhook-id, so subscriptions sharing an event must not share one.
    expect(webhookIds).toHaveLength(2)
    expect(new Set(webhookIds).size).toBe(2)
    expect(webhookIds).not.toContain('d1')
    for (const client of clients) await client.close()
  })

  it('reads Events errors as EventsError kinds', async () => {
    const pollable = defineMcpEvent({
      name: 'ticket.updated',
      payloadSchema,
      check: () => ({ events: [], cursor: '0' }),
    })
    const { client } = await connect(createMcpHandler({ events: [pollable] }))
    const request = (method: string, params: Record<string, unknown>) =>
      client.request({ method, params }, z.unknown()).catch((error: unknown) => {
        expect(error).toBeInstanceOf(ProtocolError)
        return EventsError.fromProtocolError(error as ProtocolError)
      })

    expect(
      await request('events/poll', { name: 'nope', arguments: {}, cursor: null }),
    ).toMatchObject({ kind: 'notFound' })
    expect(
      await request('events/subscribe', {
        name: 'ticket.updated',
        arguments: {},
        delivery: {
          mode: 'webhook',
          url: 'https://hooks.example.com/a',
          secret: `whsec_${btoa('x'.repeat(32))}`,
        },
      }),
    ).toMatchObject({ kind: 'unsupported', data: { feature: 'deliveryMode', value: 'webhook' } })
    await client.close()
  })

  it('refuses an events request whose Mcp-Name header is missing or names another type', async () => {
    const pollable = defineMcpEvent({
      name: 'ticket.updated',
      payloadSchema,
      check: () => ({ events: [], cursor: '0' }),
    })
    const handler = createMcpHandler({ events: [pollable] } satisfies McpHandlerOptions)
    for (const name of [undefined, 'other.type']) {
      const request = mcpRequest('events/poll', {
        name: 'ticket.updated',
        arguments: {},
        cursor: null,
      })
      const headers = new Headers(request.headers)
      if (name === undefined) headers.delete('mcp-name')
      else headers.set('mcp-name', name)
      const response = await handler.fetch(
        new Request(request.url, { method: 'POST', headers, body: await request.text() }),
      )
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: { code: -32020 } })
    }
  })
})
