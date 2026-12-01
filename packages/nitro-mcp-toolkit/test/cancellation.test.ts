import { describe, expect, it } from 'vitest'
import { MODERN_PROTOCOL_VERSION, createMcpHandler, defineMcpTool } from '../src/runtime/index.ts'
import type { McpHandler, McpHandlerOptions } from '../src/runtime/index.ts'
import { onSdk } from './helpers/engine.ts'

const JSON_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
}

function post(handler: McpHandler, token: string, body: unknown, headers = {}) {
  return handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { ...JSON_HEADERS, authorization: `Bearer ${token}`, ...headers },
      body: JSON.stringify(body),
    }),
  )
}

/** Alice may call `slow`; Bob lacks its scope. */
function slowEndpoint(options: McpHandlerOptions = {}) {
  let entered!: (signal: AbortSignal) => void
  const running = new Promise<AbortSignal>((resolve) => {
    entered = resolve
  })
  let finish!: () => void
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })
  const handler = createMcpHandler({
    ...options,
    auth: {
      schemes: ['bearer'],
      validate: ({ token }, event) => {
        event.context.oauth = { sub: token, scope: token === 'alice' ? 'jobs:run' : '' }
        return true
      },
    },
    tools: [
      defineMcpTool({
        name: 'slow',
        scopes: ['jobs:run'],
        handler: async (event) => {
          entered(event.context.mcp.signal!)
          await finished
          return 'done'
        },
      }),
    ],
  })
  return { handler, running, finish }
}

function callSlow(
  handler: McpHandler,
  era: 'modern' | 'legacy',
  headers: Record<string, string> = {},
) {
  const modern = era === 'modern'
  return post(
    handler,
    'alice',
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'slow',
        ...(modern
          ? {
              _meta: {
                'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
                'io.modelcontextprotocol/clientCapabilities': {},
              },
            }
          : {}),
      },
    },
    modern
      ? {
          'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
          'mcp-method': 'tools/call',
          'mcp-name': 'slow',
          ...headers,
        }
      : headers,
  )
}

const cancel = (requestId: number) => ({
  jsonrpc: '2.0',
  method: 'notifications/cancelled',
  params: { requestId, reason: 'not yours' },
})

describe('request cancellation', () => {
  it.for(['modern', 'legacy'] as const)(
    'does not let another caller cancel a %s request by guessing its id',
    async (era) => {
      const { handler, running, finish } = slowEndpoint()
      const call = callSlow(handler, era)
      const signal = await running

      const denied = await post(handler, 'bob', {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'slow' },
      })
      expect(await denied.text()).toContain('-32003')

      expect((await post(handler, 'bob', cancel(7))).status).toBe(202)
      expect(signal.aborted).toBe(false)
      // h3-mcp needs the toolkit to refuse a batch it cannot inspect; the SDK
      // serves each request on its own instance, so no batch reaches another's.
      expect((await post(handler, 'bob', [cancel(7)])).status).toBe(onSdk ? 202 : 400)
      expect(signal.aborted).toBe(false)

      finish()
      expect(await (await call).text()).toContain('done')
    },
  )

  it('still authenticates a cancellation it does not forward', async () => {
    const { handler } = slowEndpoint()
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(cancel(7)),
      }),
    )
    expect(response.status).toBe(401)
  })

  it('refuses an unauthenticated caller before reading its body, with limits off', async () => {
    const { handler } = slowEndpoint({ limits: false })
    // A body that never ends: reading it before authentication would hang.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('[{"jsonrpc":"2.0",'))
      },
    })
    const response = handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: JSON_HEADERS,
        body,
        duplex: 'half',
      }),
    )
    const settled = await Promise.race([
      response.then((answer) => answer.status),
      new Promise((resolve) => setTimeout(resolve, 1000, 'still reading')),
    ])
    expect(settled).toBe(401)
  })

  it.skipIf(onSdk)('caps the legacy sessions that session: true keeps', async () => {
    const { handler } = slowEndpoint({ session: true })
    const initialize = async (id: number) => {
      const response = await post(handler, 'alice', {
        jsonrpc: '2.0',
        id,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'alice', version: '1.0.0' },
        },
      })
      return { session: response.headers.get('mcp-session-id'), text: await response.text() }
    }
    const opened = await Promise.all(Array.from({ length: 1000 }, (_, id) => initialize(id)))
    expect(opened.every(({ session }) => session)).toBe(true)

    const refused = await initialize(1000)
    expect(refused.session).toBeNull()
    expect(refused.text).toContain('Too many active sessions')
  })

  it.skipIf(onSdk)('lets a legacy client cancel its own request within its session', async () => {
    const { handler, running, finish } = slowEndpoint({ session: true })
    const initialized = await post(handler, 'alice', {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'alice', version: '1.0.0' },
      },
    })
    const session = { 'mcp-session-id': initialized.headers.get('mcp-session-id')! }
    await initialized.body?.cancel()

    const call = callSlow(handler, 'legacy', session)
    const signal = await running
    expect((await post(handler, 'alice', cancel(7), session)).status).toBe(202)
    expect(signal.aborted).toBe(true)
    finish()
    await call
  })
})
