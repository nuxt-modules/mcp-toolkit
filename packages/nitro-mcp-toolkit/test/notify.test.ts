import { describe, expect, it, vi } from 'vitest'
import {
  MODERN_PROTOCOL_VERSION,
  createMcpHandler,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
} from '../src/runtime/index.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import type { McpHandler } from '../src/runtime/index.ts'
import { onSdk } from './helpers/engine.ts'

function serve() {
  return createMcpHandler({
    tools: [defineMcpTool({ name: 'ping', handler: () => 'pong' })],
    resources: [defineMcpResource({ name: 'readme', uri: 'docs://readme', handler: () => 'hi' })],
    prompts: [defineMcpPrompt({ name: 'standup', handler: () => 'Summarize yesterday.' })],
  })
}

function listen(handler: McpHandler, id: number) {
  return handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
        'mcp-method': 'subscriptions/listen',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'subscriptions/listen',
        params: {
          notifications: { toolsListChanged: true },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    }),
  )
}

describe('handler.notify', () => {
  it('pushes list-changed events to a client listening for them', async () => {
    const handler = serve()
    await using client = await createMcpTestClient(handler)

    const seen: string[] = []
    client.setNotificationHandler('notifications/tools/list_changed', () => {
      seen.push('tools')
    })
    client.setNotificationHandler('notifications/prompts/list_changed', () => {
      seen.push('prompts')
    })
    client.setNotificationHandler('notifications/resources/list_changed', () => {
      seen.push('resources')
    })
    client.setNotificationHandler('notifications/resources/updated', (notification) => {
      seen.push(`updated:${String(notification.params?.uri ?? '')}`)
    })
    const subscription = await client.listen({
      toolsListChanged: true,
      promptsListChanged: true,
      resourcesListChanged: true,
      resourceSubscriptions: ['docs://readme'],
    })

    handler.notify.toolsChanged()
    handler.notify.promptsChanged()
    handler.notify.resourcesChanged()
    handler.notify.resourceUpdated('docs://readme')
    await vi.waitFor(() =>
      expect(seen.sort()).toEqual(['prompts', 'resources', 'tools', 'updated:docs://readme']),
    )

    await subscription.close()
  })
})

describe.skipIf(!onSdk)('subscriptions/listen capacity', () => {
  it('counts open subscriptions across requests to one endpoint', async () => {
    const handler = serve()
    const open = await Promise.all(Array.from({ length: 1024 }, (_, id) => listen(handler, id)))
    expect(open.every((response) => response.status === 200)).toBe(true)

    const refused = await listen(handler, 1024)
    expect(refused.headers.get('content-type')).toContain('application/json')
    expect(await refused.text()).toContain('Subscription limit reached')

    // Closing one stream frees its place.
    await open[0]!.body!.cancel()
    const admitted = await listen(handler, 1025)
    expect(admitted.headers.get('content-type')).toContain('text/event-stream')

    await Promise.all([...open.slice(1), admitted].map((response) => response.body!.cancel()))
  })
})

describe('event.context.mcp.notifier', () => {
  it('is the same object as handler.notify, reachable without importing the handler', async () => {
    const seen: string[] = []
    const purge = defineMcpTool({
      name: 'purge',
      handler: (event) => {
        event.context.mcp.notifier.resourcesChanged()
        return 'ok'
      },
    })
    const handler = createMcpHandler({
      tools: [purge],
      resources: [defineMcpResource({ name: 'readme', uri: 'docs://readme', handler: () => 'hi' })],
    })
    await using client = await createMcpTestClient(handler)

    client.setNotificationHandler('notifications/resources/list_changed', () => {
      seen.push('resources')
    })
    const subscription = await client.listen({ resourcesListChanged: true })

    await client.callTool({ name: 'purge' })
    await vi.waitFor(() => expect(seen).toEqual(['resources']))

    await subscription.close()
  })
})

describe.skipIf(onSdk)('subscriptions/listen on Vercel', () => {
  it("ends the stream with a complete result before the invocation's deadline", async () => {
    const VERCEL = Symbol.for('@vercel/request-context')
    // Vercel ends the invocation 5.1 s from now; the stream must finish first.
    const deadline = Date.now() + 5100
    Reflect.set(globalThis, VERCEL, { get: () => ({ deadline }) })
    try {
      const response = await listen(serve(), 1)
      expect(response.headers.get('content-type')).toContain('text/event-stream')
      const body = await response.text()
      expect(Date.now()).toBeLessThan(deadline)
      expect(body).toContain('"resultType":"complete"')
    } finally {
      Reflect.deleteProperty(globalThis, VERCEL)
    }
  })
})
