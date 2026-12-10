import { AsyncLocalStorage } from 'node:async_hooks'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  createMcpHandler,
  createMcpOAuth,
  defineMcpObserver,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
} from '../src/runtime/index.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import type {
  McpAuthDecision,
  McpHandlerOptions,
  McpMessage,
  McpOperationEnd,
  McpOperationInfo,
  McpRequestEnd,
} from '../src/runtime/index.ts'

const TOKEN = 'secret-token-value'

/** A bare 2025-revision `ping`, which both engines answer. */
const ping = (token: string, headers: Record<string, string> = {}) =>
  new Request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-11-25',
      authorization: `Bearer ${token}`,
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  })

/** Records every event an observer receives, in order. */
function recorder() {
  const events: string[] = []
  const operations: { info: McpOperationInfo; end: McpOperationEnd }[] = []
  const requests: McpRequestEnd[] = []
  const auth: McpAuthDecision[] = []
  const observer = defineMcpObserver({
    name: 'recorder',
    request: (info) => {
      events.push(`request ${info.method ?? '?'}`)
      return {
        end: (end) => {
          events.push(`request:end ${end.status}`)
          requests.push(end)
        },
      }
    },
    operation: (info) => {
      events.push(`operation ${info.method} ${info.name}`)
      return {
        end: (end) => {
          events.push(`operation:end ${end.outcome}`)
          operations.push({ info, end })
        },
      }
    },
    auth: (decision) => {
      events.push(`auth ${decision.stage} ${decision.outcome}`)
      auth.push(decision)
    },
  })
  return { observer, events, operations, requests, auth }
}

function serve(options: McpHandlerOptions) {
  return createMcpHandler({
    name: 'observed',
    version: '1.0.0',
    auth: {
      schemes: ['bearer'],
      validate: ({ token }, event) => {
        if (token !== TOKEN) return false
        event.context.oauth = { sub: 'user_1', scope: 'todos:read' }
        return true
      },
    },
    ...options,
  })
}

function connect(handler: ReturnType<typeof createMcpHandler>) {
  return createMcpTestClient(handler, { headers: { authorization: `Bearer ${TOKEN}` } })
}

describe('observers', () => {
  it('sees a tool call from request start to request end, with its MCP context', async () => {
    const { observer, events, operations, requests } = recorder()
    const handler = serve({
      observers: [observer],
      tools: [
        defineMcpTool({
          name: 'add',
          group: 'math',
          tags: ['pure'],
          annotations: { readOnlyHint: true },
          inputSchema: z.object({ a: z.number(), b: z.number() }),
          handler: ({ a, b }) => a + b,
        }),
      ],
    })
    await using client = await connect(handler)
    events.length = 0

    await client.callTool({ name: 'add', arguments: { a: 2, b: 3 } })

    expect(events).toEqual([
      'request tools/call',
      'auth authenticate granted',
      'operation tools/call add',
      'operation:end success',
      'request:end 200',
    ])
    const [{ info, end }] = operations.slice(-1)
    expect(info).toMatchObject({
      kind: 'tool',
      method: 'tools/call',
      name: 'add',
      group: 'math',
      tags: ['pure'],
      annotations: { readOnlyHint: true },
      arguments: { a: 2, b: 3 },
      era: 'modern',
      protocolVersion: '2026-07-28',
    })
    expect(info.requestId).toBeDefined()
    expect(info.signal).toBeInstanceOf(AbortSignal)
    expect(end.result).toMatchObject({ content: [{ type: 'text', text: '5' }] })
    expect(requests.at(-1)?.rejected).toBeUndefined()
  })

  it('reports resources, templates and prompts the same way as tools', async () => {
    const { observer, operations } = recorder()
    const handler = serve({
      observers: [observer],
      resources: [
        defineMcpResource({ name: 'readme', uri: 'docs://readme', handler: () => 'hello' }),
        defineMcpResource({
          name: 'page',
          uriTemplate: 'docs://pages/{slug}',
          handler: (uri, { slug }) => `page ${slug}`,
        }),
      ],
      prompts: [
        defineMcpPrompt({
          name: 'review',
          inputSchema: z.object({ path: z.string() }),
          handler: ({ path }) => `Review ${path}`,
        }),
      ],
    })
    await using client = await connect(handler)

    await client.readResource({ uri: 'docs://readme' })
    await client.readResource({ uri: 'docs://pages/intro' })
    await client.getPrompt({ name: 'review', arguments: { path: 'a.ts' } })

    expect(
      operations.map(({ info, end }) => ({
        kind: info.kind,
        method: info.method,
        name: info.name,
        uri: info.uri,
        arguments: info.arguments,
        outcome: end.outcome,
      })),
    ).toEqual([
      {
        kind: 'resource',
        method: 'resources/read',
        name: 'readme',
        uri: 'docs://readme',
        arguments: undefined,
        outcome: 'success',
      },
      {
        kind: 'resource',
        method: 'resources/read',
        name: 'page',
        uri: 'docs://pages/intro',
        arguments: { slug: 'intro' },
        outcome: 'success',
      },
      {
        kind: 'prompt',
        method: 'prompts/get',
        name: 'review',
        uri: undefined,
        arguments: { path: 'a.ts' },
        outcome: 'success',
      },
    ])
  })

  it('measures each result once, in UTF-8 bytes, and nothing for a refused call', async () => {
    const { observer, operations } = recorder()
    const text = 'é'.repeat(1000)
    const handler = serve({
      observers: [observer],
      tools: [
        defineMcpTool({ name: 'accents', handler: () => text }),
        defineMcpTool({ name: 'admin', scopes: ['todos:write'], handler: () => 'never' }),
      ],
      resources: [
        defineMcpResource({ name: 'readme', uri: 'docs://readme', handler: () => 'hello' }),
      ],
    })
    await using client = await connect(handler)

    await client.callTool({ name: 'accents' })
    await client.readResource({ uri: 'docs://readme' })
    await client.callTool({ name: 'admin' }).catch(() => undefined)

    const [tool, resource, refused] = operations.map(({ end }) => end)
    expect(tool!.result).toEqual({ content: [{ type: 'text', text }] })
    // 39 bytes of JSON around 1000 two-byte characters, and a quarter of that as tokens.
    expect(tool).toMatchObject({ responseBytes: 2039, estimatedResponseTokens: 510 })
    expect(resource!.responseBytes).toBe(
      new TextEncoder().encode(JSON.stringify(resource!.result)).byteLength,
    )
    expect(refused).toMatchObject({ outcome: 'refused' })
    expect(refused).not.toHaveProperty('responseBytes')
    expect(refused).not.toHaveProperty('estimatedResponseTokens')
  })

  it('does not serialize a result to measure it when nothing observes the call', async () => {
    const serializations = async (options: Pick<McpHandlerOptions, 'tracing'>) => {
      let count = 0
      const rows = { toJSON: () => (count++, [1, 2, 3]) }
      const handler = createMcpHandler({
        ...options,
        tools: [defineMcpTool({ name: 'rows', handler: () => ({ rows }) })],
      })
      await using client = await createMcpTestClient(handler)
      await client.callTool({ name: 'rows' })
      return count
    }

    // No OpenTelemetry tracer is registered, so the default tracing opens no scope.
    expect(await serializations({})).toBe(await serializations({ tracing: false }))
  })

  it('reports a missing scope as a refused operation and a denied scope decision', async () => {
    const { observer, operations, auth } = recorder()
    const handler = serve({
      observers: [observer],
      tools: [defineMcpTool({ name: 'purge', scopes: ['todos:write'], handler: () => 'gone' })],
    })
    await using client = await connect(handler)

    await expect(client.callTool({ name: 'purge' })).rejects.toThrow()

    expect(operations.at(-1)?.end).toMatchObject({ outcome: 'refused', code: -32003 })
    expect(auth.at(-1)).toMatchObject({
      stage: 'scope',
      outcome: 'denied',
      subject: 'user_1',
      required: ['todos:write'],
      missing: ['todos:write'],
      kind: 'tool',
      name: 'purge',
    })
  })

  it('reports a refused token without the credential reaching any payload', async () => {
    const { observer, auth, requests } = recorder()
    const handler = serve({ observers: [observer], tools: [] })

    const response = await handler.fetch(ping('wrong-token-value'))

    expect(response.status).toBe(401)
    expect(auth).toMatchObject([{ stage: 'authenticate', outcome: 'denied', scheme: 'bearer' }])
    expect(requests).toMatchObject([{ status: 401, rejected: 'unauthenticated' }])
    const payloads = JSON.stringify([auth.map(({ event: _event, ...rest }) => rest), requests])
    expect(payloads).not.toContain('wrong-token-value')
  })

  it.each([
    ['no credential', {}],
    ['a malformed credential', { authorization: 'Bearer bad\ttoken' }],
  ])('reports %s as a denied authentication', async (_case, headers) => {
    const { observer, auth, requests } = recorder()
    const handler = serve({ observers: [observer] })
    const request = ping(TOKEN)
    request.headers.delete('authorization')
    for (const [name, value] of Object.entries(headers)) request.headers.set(name, value)

    const response = await handler.fetch(request)

    expect(response.status).toBe(401)
    expect(auth.map(({ stage, outcome, scheme }) => ({ stage, outcome, scheme }))).toEqual([
      { stage: 'authenticate', outcome: 'denied', scheme: undefined },
    ])
    expect(requests).toMatchObject([{ status: 401, rejected: 'unauthenticated' }])
  })

  it('reports a static token as a granted authentication and a wrong one as denied', async () => {
    const { observer, auth } = recorder()
    const handler = createMcpHandler({
      observers: [observer],
      auth: { schemes: ['bearer', 'api-key'], tokens: [` ${TOKEN} `] },
    })

    expect((await handler.fetch(ping(TOKEN))).status).toBe(200)
    expect((await handler.fetch(ping('wrong-token-value'))).status).toBe(401)
    const apiKey = ping(TOKEN, { 'x-api-key': TOKEN })
    apiKey.headers.delete('authorization')
    expect((await handler.fetch(apiKey)).status).toBe(200)

    expect(auth.map(({ stage, outcome, scheme }) => ({ stage, outcome, scheme }))).toEqual([
      { stage: 'authenticate', outcome: 'granted', scheme: 'bearer' },
      { stage: 'authenticate', outcome: 'denied', scheme: 'bearer' },
      { stage: 'authenticate', outcome: 'granted', scheme: 'api-key' },
    ])
  })

  it('reports a verified token with no subject as denied when authorize needs one', async () => {
    const { observer, auth, requests } = recorder()
    const handler = createMcpHandler({
      observers: [observer],
      oauth: createMcpOAuth({
        resource: 'http://localhost/mcp',
        issuer: ['https://auth.example.com'],
        verify: (token, event) => {
          event.context.oauth = { scope: 'todos:read' }
          return token === TOKEN
        },
      }),
      authorize: () => true,
    })

    expect((await handler.fetch(ping(TOKEN))).status).toBe(401)
    expect(auth.map(({ stage, outcome }) => ({ stage, outcome }))).toEqual([
      { stage: 'authenticate', outcome: 'denied' },
    ])
    expect(requests).toMatchObject([{ status: 401, rejected: 'unauthenticated' }])
  })

  it('reports an authorize decision and the forbidden request it ends in', async () => {
    const { observer, auth, requests } = recorder()
    const handler = createMcpHandler({
      observers: [observer],
      oauth: createMcpOAuth({
        resource: 'http://localhost/mcp',
        issuer: ['https://auth.example.com'],
        verify: (token, event) => {
          if (token !== TOKEN) return false
          event.context.oauth = { sub: 'user_1' }
          return true
        },
      }),
      authorize: (identity) => identity.sub === 'admin',
      tools: [defineMcpTool({ name: 'ping', handler: () => 'pong' })],
    })

    const response = await handler.fetch(ping(TOKEN))

    expect(response.status).toBe(403)
    expect(auth.map(({ stage, outcome, subject }) => ({ stage, outcome, subject }))).toEqual([
      { stage: 'authenticate', outcome: 'granted', subject: 'user_1' },
      { stage: 'authorize', outcome: 'denied', subject: 'user_1' },
    ])
    expect(requests).toMatchObject([{ status: 403, rejected: 'forbidden' }])
  })

  it('reports an unknown X-MCP-Tools name as a rejected request', async () => {
    const { observer, requests, operations } = recorder()
    const handler = serve({
      observers: [observer],
      tools: [defineMcpTool({ name: 'ping', handler: () => 'pong' })],
    })

    const response = await handler.fetch(ping(TOKEN, { 'x-mcp-tools': 'nope' }))

    expect(response.status).toBe(400)
    expect(requests).toMatchObject([{ status: 400, rejected: 'unknown-tools' }])
    expect(operations).toEqual([])
  })

  it('reports a tool still running when the client goes away as cancelled', async () => {
    const { observer, operations, requests } = recorder()
    let entered!: () => void
    const running = new Promise<void>((resolve) => {
      entered = resolve
    })
    const handler = serve({
      observers: [observer],
      tools: [
        defineMcpTool({
          name: 'slow',
          handler: (event) => {
            const signal = event.context.mcp.signal!
            entered()
            return new Promise<string>((resolve) =>
              signal.addEventListener('abort', () => resolve('late'), { once: true }),
            )
          },
        }),
      ],
    })
    const controller = new AbortController()
    const request = new Request('http://localhost/mcp', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-11-25',
        authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        // A progress token makes h3-mcp answer with a stream it can watch close.
        params: { name: 'slow', arguments: {}, _meta: { progressToken: 1 } },
      }),
    })

    // The SDK follows the request's signal; h3-mcp follows its response stream.
    const response = handler.fetch(request)
    await running
    controller.abort()
    void response.then((result) => result.body?.cancel()).catch(() => {})
    await expect.poll(() => operations.at(-1)?.end.outcome).toBe('cancelled')
    await expect.poll(() => requests.length).toBe(1)
  })

  it('reports each answered JSON-RPC message, with its legacy session, and none refused at the door', async () => {
    const messages: McpMessage[] = []
    const handler = serve({
      session: true,
      tools: [defineMcpTool({ name: 'echo', handler: () => 'ok' })],
      observers: [defineMcpObserver({ name: 'messages', message: (m) => void messages.push(m) })],
    })
    const client = await createMcpTestClient(handler, {
      era: 'legacy',
      headers: { authorization: `Bearer ${TOKEN}` },
    })
    await using _client = client
    await client.listTools()
    await handler.fetch(ping('wrong-token'))

    expect(messages.map((m) => m.method)).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/list',
    ])
    const [initialize, initialized, list] = messages
    // `initialize` opens the session, so only the response carries its id.
    expect(initialize!.sessionId).toMatch(/\S/)
    expect(list!.sessionId).toBe(initialize!.sessionId)
    expect(initialize!.params).toMatchObject({
      clientInfo: { name: 'nitro-mcp-toolkit-test-client' },
    })
    expect(initialized).not.toHaveProperty('id')
    expect(list!.result).toMatchObject({ tools: [{ name: 'echo' }] })
    expect(list!.status).toBe(200)
  })

  it('reports only the methods an observer names in messageMethods', async () => {
    const named: McpMessage[] = []
    const every: McpMessage[] = []
    const handler = serve({
      tools: [defineMcpTool({ name: 'echo', handler: () => 'ok' })],
      observers: [
        defineMcpObserver({
          name: 'named',
          messageMethods: ['tools/list'],
          message: (m) => void named.push(m),
        }),
        defineMcpObserver({ name: 'every', message: (m) => void every.push(m) }),
      ],
    })
    const client = await createMcpTestClient(handler, {
      era: 'legacy',
      headers: { authorization: `Bearer ${TOKEN}` },
    })
    await using _client = client
    await client.listTools()
    await client.callTool({ name: 'echo', arguments: {} })

    expect(named.map((m) => m.method)).toEqual(['tools/list'])
    expect(named[0]!.result).toMatchObject({ tools: [{ name: 'echo' }] })
    expect(every.map((m) => m.method)).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/call',
    ])
  })

  it('reports a JSON-RPC error answer as error, without a result', async () => {
    const messages: McpMessage[] = []
    const handler = serve({
      observers: [defineMcpObserver({ name: 'messages', message: (m) => void messages.push(m) })],
    })
    // An event-stream answer is reported as the client reads it.
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-11-25',
          authorization: `Bearer ${TOKEN}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'no/such-method' }),
      }),
    )
    await response.text()

    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ method: 'no/such-method', id: 7, error: { code: -32601 } })
    expect(messages[0]).not.toHaveProperty('result')
  })

  it('runs the handler inside every observer scope, outermost first', async () => {
    const storage = new AsyncLocalStorage<string[]>()
    let seen: string[] | undefined
    const wrapping = (label: string) =>
      defineMcpObserver({
        name: label,
        operation: () => ({
          run: (next) => storage.run([...(storage.getStore() ?? []), label], next),
        }),
      })
    const handler = serve({
      observers: [wrapping('outer'), wrapping('inner')],
      tools: [
        defineMcpTool({
          name: 'probe',
          handler: async () => {
            await Promise.resolve()
            seen = storage.getStore()
            return 'ok'
          },
        }),
      ],
    })
    await using client = await connect(handler)

    await client.callTool({ name: 'probe' })

    expect(seen).toEqual(['outer', 'inner'])
  })
})
