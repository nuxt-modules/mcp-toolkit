import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createMcpHandler, defineMcpTool } from '../src/runtime/index.ts'
import type { McpHandler } from '../src/runtime/index.ts'
import { createMcpTestClient } from '../src/testing/index.ts'

// One definition set must serve both protocol revisions, so the two eras can
// never drift apart.
describe('protocol eras', () => {
  const eras = ['modern', 'legacy'] as const

  it.for(eras)('serves a %s client from the same handler', async (era) => {
    const seenEras: string[] = []
    const handler = createMcpHandler({
      name: 'both',
      tools: [
        defineMcpTool({
          name: 'greet',
          inputSchema: z.object({ name: z.string() }),
          handler: ({ name }, event) => {
            seenEras.push(event.context.mcp.era ?? 'missing')
            return `Hello ${name}`
          },
        }),
      ],
    })

    await using client = await createMcpTestClient(handler, { era })

    const { tools } = await client.listTools()
    expect(tools).toMatchObject([{ name: 'greet' }])

    const result = await client.callTool({ name: 'greet', arguments: { name: 'Ada' } })
    expect(result.content).toEqual([{ type: 'text', text: 'Hello Ada' }])
    expect(seenEras).toEqual([era])
  })

  it('refuses a legacy client when the endpoint is modern-only', async () => {
    const handler = createMcpHandler({
      era: 'modern',
      tools: [defineMcpTool({ name: 'ping', handler: () => 'pong' })],
    })

    await expect(createMcpTestClient(handler, { era: 'legacy' })).rejects.toThrow(
      /Unsupported protocol version/,
    )
  })

  it('serves only 2025-era clients when the endpoint is legacy-only', async () => {
    const handler = createMcpHandler({
      era: 'legacy',
      tools: [defineMcpTool({ name: 'ping', handler: () => 'pong' })],
    })

    await using legacy = await createMcpTestClient(handler, { era: 'legacy' })
    expect(await legacy.callTool({ name: 'ping' })).toMatchObject({
      content: [{ type: 'text', text: 'pong' }],
    })
    await expect(createMcpTestClient(handler, { era: 'modern' })).rejects.toThrow(
      /Version negotiation failed/,
    )
  })
})

describe('legacy sessions', () => {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  }
  const send = (handler: McpHandler, method: string, session?: string, body?: unknown) =>
    handler.fetch(
      new Request('http://localhost/mcp', {
        method,
        headers: { ...headers, ...(session ? { 'mcp-session-id': session } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    )
  const initialize = {
    jsonrpc: '2.0',
    id: 0,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'c', version: '1' },
    },
  }
  const listTools = { jsonrpc: '2.0', id: 1, method: 'tools/list' }

  it('keeps a session from its handshake until the client ends it', async () => {
    const handler = createMcpHandler({
      session: true,
      tools: [defineMcpTool({ name: 'ping', handler: () => 'pong' })],
    })

    expect((await send(handler, 'POST', undefined, listTools)).status).toBe(400)
    const opened = await send(handler, 'POST', undefined, initialize)
    const session = opened.headers.get('mcp-session-id')!
    expect(session).toBeTruthy()
    await opened.body?.cancel()

    const listed = await send(handler, 'POST', session, listTools)
    expect(listed.status).toBe(200)
    expect(await listed.text()).toContain('"name":"ping"')
    expect((await send(handler, 'POST', 'unknown', listTools)).status).toBe(404)

    expect((await send(handler, 'DELETE', session)).status).toBe(200)
    expect((await send(handler, 'POST', session, listTools)).status).toBe(404)
  })

  it('serves each request in a session with its own event', async () => {
    const handler = createMcpHandler({
      session: true,
      tools: [
        defineMcpTool({
          name: 'whoami',
          handler: (event) =>
            `${event.req.headers.get('x-user')} in ${event.context.mcp.sessionId}`,
        }),
      ],
    })
    const opened = await send(handler, 'POST', undefined, initialize)
    const session = opened.headers.get('mcp-session-id')!
    await opened.body?.cancel()

    const call = (user: string, id: number) =>
      handler
        .fetch(
          new Request('http://localhost/mcp', {
            method: 'POST',
            headers: { ...headers, 'mcp-session-id': session, 'x-user': user },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id,
              method: 'tools/call',
              params: { name: 'whoami' },
            }),
          }),
        )
        .then((response) => response.text())

    const [ada, bob] = await Promise.all([call('ada', 1), call('bob', 2)])
    expect(ada).toContain(`"text":"ada in ${session}"`)
    expect(bob).toContain(`"text":"bob in ${session}"`)
  })
})
