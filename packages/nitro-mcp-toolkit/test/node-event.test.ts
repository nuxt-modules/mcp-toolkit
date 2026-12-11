import { Readable } from 'node:stream'
import { H3Event } from 'h3'
import { describe, expect, it, vi } from 'vitest'
import { createMcpHandler, defineMcpTool } from '../src/runtime/index.ts'
import { serveNodeEvent } from '../src/runtime/node-event.ts'
import type { McpNodeEvent } from '../src/runtime/node-event.ts'

const payload = '{"jsonrpc":"2.0","id":1,"method":"ping"}'

type NodeRequest = McpNodeEvent['node']['req']

async function* socket(...chunks: Uint8Array[]): AsyncGenerator<Uint8Array> {
  yield* chunks
}

// The shapes an H3 v1 request body takes: streamed from the socket, or already
// attached by Nitro 2's `localFetch` (unenv) or by middleware that read it.
function eventWith(
  req: Omit<NodeRequest, typeof Symbol.asyncIterator>,
  ...pending: Uint8Array[]
): McpNodeEvent {
  return {
    node: {
      req: Object.assign(socket(...pending), { url: '/mcp' }, req),
      res: { once: () => {} },
    },
    method: 'POST',
    headers: new Headers({ host: 'example.com', 'content-type': 'application/json' }),
    context: {},
  }
}

async function bodySeen(event: McpNodeEvent) {
  let seen: { url: string; body: string } | undefined
  await serveNodeEvent(event, async (request) => {
    seen = { url: request.url, body: await request.text() }
    return new Response(null, { status: 202 })
  })
  return seen
}

describe('serving an H3 v1 event', () => {
  it.for<[string, () => NodeRequest['body']]>([
    ['a web stream', () => new Blob([payload]).stream()],
    ['a Node stream', () => Readable.from([Buffer.from(payload)])],
    ['a promised buffer', () => Promise.resolve(new TextEncoder().encode(payload))],
    ['a string', () => payload],
  ])('reads a body attached as %s', async ([, body]) => {
    expect(await bodySeen(eventWith({ body: body() }))).toEqual({
      url: 'http://example.com/mcp',
      body: payload,
    })
  })

  it('reads a body still on the socket', async () => {
    expect((await bodySeen(eventWith({}, new TextEncoder().encode(payload))))?.body).toBe(payload)
  })
})

describe('serving an H3 v2 event with a stand-in event.node', () => {
  const handler = createMcpHandler({
    tools: [defineMcpTool({ name: 'echo', handler: (event) => event.url.pathname })],
  })

  // Nuxt 4.7 on Nitro 3, as on Vercel's web entry: the compatibility layer gives every event an
  // `event.node` without a Node.js response, and a `nuxt/server` middleware buffers the body
  // behind a request whose `clone()` returns `event.req` as it is when called.
  function nuxtEvent(body: string): H3Event {
    const request = new Request('https://example.com/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
      },
      body,
    })
    const event: H3Event = new H3Event(
      new Proxy(request, {
        get(target, property) {
          if (property === 'clone') return () => event.req
          if (property === 'bodyUsed') return false
          if (property === 'body') return new Response(body).body
          if (property === 'json' || property === 'text')
            return () => new Response(body)[property]()
          const value: unknown = Reflect.get(target, property, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      }),
    )
    Object.defineProperty(event, 'node', {
      configurable: true,
      value: { req: { url: '/mcp' }, res: {} },
    })
    return event
  }

  it('reads the body from event.req', async () => {
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo' } }
    const response = await handler(nuxtEvent(JSON.stringify(call)))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      id: 1,
      result: { content: [{ type: 'text', text: '/mcp' }] },
    })
  })
})

describe('event.node on an MCP event', () => {
  const call = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'node', arguments: {} },
  })
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18',
  }
  const seen: unknown[] = []
  const handler = createMcpHandler({
    tools: [
      defineMcpTool({
        name: 'node',
        handler: (event) => {
          seen.push(event.node)
          return 'ok'
        },
      }),
    ],
  })
  const viaFetch = () =>
    handler.fetch(new Request('http://example.com/mcp', { method: 'POST', headers, body: call }))

  it('is the host request on Nitro 2, and explains once where none serves the event', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubEnv('NODE_ENV', 'production')
    await viaFetch()
    vi.unstubAllEnvs()
    expect(seen).toEqual([undefined])
    expect(warn).not.toHaveBeenCalled()

    const host = eventWith({ body: call })
    for (const [name, value] of Object.entries(headers)) host.headers.set(name, value)
    await handler(host)
    expect(seen[1]).toBe(host.node)
    expect(warn).not.toHaveBeenCalled()

    await viaFetch()
    await viaFetch()
    expect(seen.slice(2)).toEqual([undefined, undefined])
    expect(warn).toHaveBeenCalledOnce()
    expect(warn.mock.calls[0]?.[0]).toContain('Read `event.url` and `event.req.headers` instead.')
    warn.mockRestore()
  })
})
