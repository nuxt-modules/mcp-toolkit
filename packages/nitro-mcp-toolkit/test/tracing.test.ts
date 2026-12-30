import { SpanKind, SpanStatusCode, context, propagation, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base'
import { HTTPError } from 'h3'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createMcpHandler, defineMcpResource, defineMcpTool } from '../src/runtime/index.ts'
import { evlog } from '../src/runtime/evlog.ts'
import { feedback } from '../src/runtime/feedback.ts'
import { otel } from '../src/runtime/otel.ts'
import { posthog } from '../src/runtime/posthog.ts'
import { mcpClientName } from '../src/runtime/tracing.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import type { WideEvent } from 'evlog'
import type { McpFeedbackReport, McpHandlerOptions } from '../src/runtime/index.ts'
import type { McpPostHogMessage } from '../src/runtime/posthog.ts'
import type { McpTestClientOptions } from '../src/testing/index.ts'
import { onSdk } from './helpers/engine.ts'
import { mcpRequest } from './helpers/request.ts'

const exporter = new InMemorySpanExporter()
const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })
const tracer = provider.getTracer('test')

function register() {
  trace.setGlobalTracerProvider(provider)
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
  propagation.setGlobalPropagator(new W3CTraceContextPropagator())
}
function unregister() {
  trace.disable()
  context.disable()
  propagation.disable()
}

beforeAll(register)
afterAll(unregister)
beforeEach(() => exporter.reset())

function serve(options: McpHandlerOptions, client: McpTestClientOptions = {}) {
  return createMcpTestClient(
    createMcpHandler({ name: 'traced', version: '1.0.0', ...options }),
    client,
  )
}

/** Spans end once the response has been read, which can trail the client by a tick. */
async function spans() {
  await new Promise((resolve) => setTimeout(resolve, 10))
  return exporter.getFinishedSpans().filter((span) => span.instrumentationScope.name !== 'test')
}

async function span(name: string) {
  const found = (await spans()).filter((span) => span.name === name)
  expect(found).toHaveLength(1)
  return found[0]!
}

const add = defineMcpTool({
  name: 'add',
  inputSchema: z.object({ a: z.number(), b: z.number() }),
  handler: ({ a, b }) => a + b,
})

describe.each(['modern', 'legacy'] as const)('built-in tracing, %s era', (era) => {
  it('records one server span per message, with the target only once the server answered', async () => {
    await using client = await serve({ tools: [add] }, { era })
    await client.listTools()
    await client.callTool({ name: 'add', arguments: { a: 2, b: 3 } })

    const call = await span('tools/call add')
    expect(call.kind).toBe(SpanKind.SERVER)
    expect(call.status.code).toBe(SpanStatusCode.UNSET)
    expect(call.attributes).toMatchObject({
      'mcp.method.name': 'tools/call',
      'gen_ai.tool.name': 'add',
      'gen_ai.operation.name': 'execute_tool',
      'vercel.rpc.outcome': 'success',
      'vercel.rpc.route': 'mcp',
      'vercel.rpc.auth.outcome': 'anonymous',
      // {"content":[{"type":"text","text":"5"}]}
      'mcp.response.bytes': 40,
      'mcp.response.estimated_tokens': 10,
    })
    expect(call.attributes['jsonrpc.request.id']).toEqual(expect.any(String))
    expect(call.attributes['mcp.protocol.version']).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(call.attributes).not.toHaveProperty('gen_ai.tool.call.arguments')
    expect(call.attributes).not.toHaveProperty('error.type')

    const list = await span('tools/list')
    expect(list.attributes['vercel.rpc.outcome']).toBe('success')
    expect(list.attributes).not.toHaveProperty('mcp.response.bytes')
  })

  it('tells a thrown error, a tool error and a refused request apart', async () => {
    await using client = await serve(
      {
        tools: [
          add,
          defineMcpTool({
            name: 'boom',
            handler: () => {
              throw new TypeError('bad input')
            },
          }),
          defineMcpTool({
            name: 'soft',
            handler: () => ({ content: [{ type: 'text', text: 'no' }], isError: true }),
          }),
          defineMcpTool({
            name: 'lookup',
            handler: () => {
              throw new HTTPError({ status: 404, message: 'Page not found: /docs/nope' })
            },
          }),
          defineMcpTool({
            name: 'busy',
            handler: () => {
              throw new HTTPError({ status: 429, message: 'Slow down' })
            },
          }),
          defineMcpTool({
            name: 'down',
            handler: () => {
              throw new HTTPError({ status: 503, message: 'Upstream is down' })
            },
          }),
        ],
      },
      { era },
    )

    await client.callTool({ name: 'boom' })
    await client.callTool({ name: 'soft' })
    await client.callTool({ name: 'lookup' })
    await client.callTool({ name: 'busy' })
    await client.callTool({ name: 'down' })

    // A 4xx the tool threw is the caller's mistake, typed by its status.
    const lookup = await span('tools/call lookup')
    expect(lookup.status.code).toBe(SpanStatusCode.UNSET)
    expect(lookup.attributes).toMatchObject({
      'vercel.rpc.outcome': 'request_error',
      'error.type': 'not_found',
    })
    expect((await span('tools/call busy')).attributes['error.type']).toBe('rate_limited')
    const down = await span('tools/call down')
    expect(down.status.code).toBe(SpanStatusCode.ERROR)
    expect(down.attributes['vercel.rpc.outcome']).toBe('execution_failure')

    exporter.reset()
    await client.callTool({ name: 'boom' })
    await client.callTool({ name: 'soft' })
    await client.callTool({ name: 'missing' }).catch(() => undefined)
    await client.callTool({ name: 'add', arguments: { a: 'two' } }).catch(() => undefined)

    const boom = await span('tools/call boom')
    expect(boom.status.code).toBe(SpanStatusCode.ERROR)
    expect(boom.attributes).toMatchObject({
      'vercel.rpc.outcome': 'execution_failure',
      'error.type': 'internal_error',
    })
    expect(boom.events.map((event) => event.name)).toEqual(['exception'])

    const soft = await span('tools/call soft')
    expect(soft.status.code).toBe(SpanStatusCode.ERROR)
    expect(soft.attributes).toMatchObject({
      'vercel.rpc.outcome': 'tool_error',
      'error.type': 'tool_error',
    })
    expect(soft.events).toEqual([])

    // Client mistakes are not server failures, and never name a tool that does not exist.
    const refused = (await spans()).filter(
      (span) =>
        span.name !== 'tools/call boom' &&
        span.name !== 'tools/call soft' &&
        span.attributes['mcp.method.name'] === 'tools/call',
    )
    expect(refused.map((span) => span.attributes['vercel.rpc.outcome'])).toEqual([
      'request_error',
      'request_error',
    ])
    // h3-mcp answers an unknown tool with -32004 on 2025 revisions, -32602 on 2026-07-28.
    expect(refused.map((span) => span.attributes['error.type'])).toEqual([
      era === 'legacy' && !onSdk ? 'not_found' : 'invalid_request',
      'invalid_request',
    ])
    expect(refused.every((span) => span.status.code === SpanStatusCode.UNSET)).toBe(true)
    expect(refused[0]?.name).toBe('tools/call')
    expect(refused[0]?.attributes).not.toHaveProperty('gen_ai.tool.name')
    expect(refused[1]?.name).toBe('tools/call add')
  })

  it('names a served tool whose call was answered with a JSON-RPC error', async () => {
    // Scopes on an endpoint with no OAuth refuse every call with -32003.
    await using client = await serve(
      { tools: [defineMcpTool({ name: 'drafts', scopes: ['drafts:read'], handler: () => 'x' })] },
      { era },
    )
    await client.callTool({ name: 'drafts' }).catch(() => undefined)

    const call = await span('tools/call drafts')
    expect(call.attributes).toMatchObject({
      'gen_ai.tool.name': 'drafts',
      'vercel.rpc.outcome': 'request_error',
      'error.type': 'forbidden',
    })
  })
})

describe('built-in tracing', () => {
  it('classifies a modern header mismatch (-32020) as a request_error', async () => {
    const handler = createMcpHandler({ name: 'traced', tools: [add] })
    const response = await handler.fetch(
      mcpRequest('tools/list', {}, { headers: { 'mcp-method': 'tools/call' } }),
    )
    await response.text()

    const list = await span('tools/list')
    expect(list.status.code).toBe(SpanStatusCode.UNSET)
    expect(list.attributes).toMatchObject({
      'vercel.rpc.outcome': 'request_error',
      'error.type': 'invalid_request',
      'rpc.response.status_code': '-32020',
    })
  })
  it('joins the request trace, links the client trace from _meta, and parents handler spans', async () => {
    const requestTrace = '4bf92f3577b34da6a3ce929d0e0e4736'
    const requestSpan = '00f067aa0ba902b7'
    const clientTrace = '0af7651916cd43dd8448eb211c80319c'
    const clientSpan = 'b7ad6b7169203331'
    await using client = await serve(
      {
        tools: [
          defineMcpTool({
            name: 'fetch-user',
            handler: async () => {
              await Promise.resolve()
              tracer.startSpan('db.query').end()
              return 'ok'
            },
          }),
        ],
      },
      { headers: { traceparent: `00-${requestTrace}-${requestSpan}-01` } },
    )

    await client.callTool({
      name: 'fetch-user',
      _meta: { traceparent: `00-${clientTrace}-${clientSpan}-01` },
    })

    const call = await span('tools/call fetch-user')
    expect(call.spanContext().traceId).toBe(requestTrace)
    expect(call.parentSpanContext?.spanId).toBe(requestSpan)
    expect(call.links.map((link) => link.context.spanId)).toEqual([clientSpan])
    const query = exporter.getFinishedSpans().find((span) => span.name === 'db.query')
    expect(query?.parentSpanContext?.spanId).toBe(call.spanContext().spanId)
  })

  it("gives evlog, PostHog and feedback the trace of the call's span", async () => {
    const requestTrace = '4bf92f3577b34da6a3ce929d0e0e4736'
    const clientTrace = '0af7651916cd43dd8448eb211c80319c'
    const logged: WideEvent[] = []
    const captured: McpPostHogMessage[] = []
    const reports: McpFeedbackReport[] = []
    const observers = [
      evlog({ drain: ({ event }) => void logged.push(event) }),
      posthog({ capture: (message) => void captured.push(message) }),
    ]
    const tools = [add]
    const sent = feedback({ send: (report) => void reports.push(report) })
    // A request-level trace wins over the client's own, which the span only links to.
    await using joined = await serve(
      { tools, observers, feedback: sent },
      { headers: { traceparent: `00-${requestTrace}-00f067aa0ba902b7-01` } },
    )
    const _meta = { traceparent: `00-${clientTrace}-b7ad6b7169203331-01` }
    await joined.callTool({ name: 'add', arguments: { a: 1, b: 2 }, _meta })
    await joined.callTool({
      name: 'send-feedback',
      arguments: { kind: 'idea', summary: 'Add a subtract tool.' },
      _meta,
    })
    // With no trace to join, the span starts a new one, which only the span knows.
    await using fresh = await serve({ tools, observers })
    await fresh.callTool({ name: 'add', arguments: { a: 3, b: 4 } })

    const calls = (await spans()).filter((span) => span.name === 'tools/call add')
    const traceIds = calls.map((span) => span.spanContext().traceId)
    expect(traceIds[0]).toBe(requestTrace)
    expect(traceIds[1]).not.toBe(requestTrace)
    const operations = logged.filter(
      (event) => typeof event.mcp === 'object' && event.mcp !== null && 'operation' in event.mcp,
    )
    expect(operations.map((event) => event.traceId)).toEqual([
      requestTrace,
      requestTrace,
      traceIds[1],
    ])
    expect(
      captured
        .filter((message) => message.event === '$mcp_tool_call')
        .map((message) => message.properties.$trace_id),
    ).toEqual(traceIds)
    expect(reports.map((report) => report.traceId)).toEqual([requestTrace])
    expect(
      captured.find((message) => message.event === '$mcp_feedback')?.properties.$trace_id,
    ).toBe(requestTrace)
  })

  it("continues the client's trace from _meta when the request carries none", async () => {
    const clientTrace = '0af7651916cd43dd8448eb211c80319c'
    const clientSpan = 'b7ad6b7169203331'
    await using client = await serve({ tools: [add] })

    await client.callTool({
      name: 'add',
      arguments: { a: 1, b: 1 },
      _meta: { traceparent: `00-${clientTrace}-${clientSpan}-01` },
    })

    const call = await span('tools/call add')
    expect(call.spanContext().traceId).toBe(clientTrace)
    expect(call.parentSpanContext?.spanId).toBe(clientSpan)
    expect(call.links).toEqual([])
  })

  it('names the client from a fixed vocabulary and never records the raw user agent', async () => {
    await using client = await serve(
      { tools: [add] },
      { headers: { 'user-agent': 'Cursor/1.4.2 (darwin arm64)' } },
    )
    await client.callTool({ name: 'add', arguments: { a: 1, b: 1 } })

    const call = await span('tools/call add')
    expect(call.attributes['vercel.rpc.client.name']).toBe('cursor')
    expect(JSON.stringify(call.attributes)).not.toContain('darwin')
  })

  it.each([
    ['opencode/latest/2.4.1/cli', undefined, 'opencode'],
    ['Perplexity-MCP/1.0', undefined, 'perplexity'],
    ['Devin-MCP-Client/1.0', undefined, 'devin'],
    ['omp/19.2.0', undefined, 'omp'],
    ['ai-sdk/2.0.69 node.js/24', undefined, 'ai-sdk'],
    ['ai-sdk/2.0.69 node.js/24', 'https://claude.ai/oauth/client.json', 'claude'],
    ['undici', undefined, 'node'],
    ['Python-urllib/3.13', undefined, 'python'],
    ['Python/3.11 aiohttp/3.14.1', undefined, 'python'],
    ['Go-http-client/2.0', undefined, 'go'],
    ['Bun/1.4.4', undefined, 'bun'],
    ['zig/0.17.1 (std.http)', undefined, 'zig'],
    ['curl/8.11.0', undefined, 'curl'],
    ['okhttp/4.12.0', undefined, 'java'],
    ['nodejs-agent/1.0', undefined, 'other'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', undefined, 'other'],
    [null, undefined, 'other'],
    ['github/cli', undefined, 'vscode'],
  ])('names user agent %s with client ID %s as %s', (userAgent, clientId, name) => {
    expect(mcpClientName(userAgent, clientId)).toBe(name)
  })

  it('names the client from clientInfo when the user agent only names a runtime', async () => {
    expect(mcpClientName('node', undefined, 'claude-code')).toBe('claude-code')
    expect(mcpClientName('Cursor/1.4', undefined, 'claude-code')).toBe('cursor')
    expect(mcpClientName('undici', undefined, 'WeKnora')).toBe('node')

    const handler = createMcpHandler({ name: 'traced', tools: [add] })
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'user-agent': 'node',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'openai-mcp (Codex)', version: '1.0.0' },
          },
        }),
      }),
    )
    await response.text()
    expect((await span('initialize')).attributes['vercel.rpc.client.name']).toBe('codex')
  })

  it('marks authenticated calls and records no span for a request refused at the door', async () => {
    const options = { tools: [add], auth: { tokens: ['test-token'] } }
    await using client = await serve(options, { headers: { authorization: 'Bearer test-token' } })
    await client.callTool({ name: 'add', arguments: { a: 1, b: 1 } })
    expect((await span('tools/call add')).attributes['vercel.rpc.auth.outcome']).toBe('authorized')

    exporter.reset()
    await expect(serve(options, { headers: { authorization: 'Bearer wrong' } })).rejects.toThrow()
    expect(await spans()).toEqual([])
  })

  it('records the agent intent and model without capturing arguments', async () => {
    await using client = await serve({ tools: [add], intent: true, model: true })

    await client.callTool({
      name: 'add',
      arguments: { a: 1, b: 2, context: 'Adding totals', llm_model: 'claude-opus-4-8' },
    })

    const call = await span('tools/call add')
    expect(call.attributes['mcp.tool.intent']).toBe('Adding totals')
    expect(call.attributes['mcp.client.model']).toBe('claude-opus-4-8')
    expect(call.attributes).not.toHaveProperty('gen_ai.tool.call.arguments')
  })

  it('captures arguments and results only when asked, through the redaction function', async () => {
    await using client = await serve({
      tools: [
        defineMcpTool({
          name: 'login',
          inputSchema: z.object({ user: z.string(), password: z.string() }),
          handler: ({ user }) => ({ welcome: user }),
        }),
      ],
      resources: [
        defineMcpResource({
          name: 'page',
          uriTemplate: 'docs://pages/{slug}',
          handler: (_uri, { slug }) => slug,
        }),
      ],
      tracing: otel({
        tracer: provider.getTracer('custom'),
        captureArguments: (args) =>
          typeof args === 'object' && args !== null && 'password' in args
            ? { ...args, password: '[redacted]' }
            : args,
        captureResult: true,
      }),
    })

    await client.callTool({ name: 'login', arguments: { user: 'ada', password: 'correct-horse' } })
    await client.readResource({ uri: 'docs://pages/intro' })

    const login = await span('tools/call login')
    expect(login.attributes['gen_ai.tool.call.arguments']).toBe(
      JSON.stringify({ user: 'ada', password: '[redacted]' }),
    )
    expect(JSON.stringify(login.attributes)).not.toContain('correct-horse')
    expect(login.attributes['gen_ai.tool.call.result']).toContain('ada')
    const read = await span('resources/read')
    expect(read.attributes['mcp.resource.uri']).toBe('docs://pages/intro')
  })

  describe('legacy batches', () => {
    const cancel = { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }
    const ping = { jsonrpc: '2.0', method: 'notifications/initialized' }

    function postBatch(options: McpHandlerOptions, batch: unknown[], token?: string) {
      const handler = createMcpHandler({
        name: 'traced',
        auth: { schemes: ['bearer'], tokens: ['valid-token'] },
        tools: [add],
        ...options,
      })
      return handler.fetch(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(batch),
        }),
      )
    }

    it('records nothing for a batch from a caller that fails authentication', async () => {
      const response = await postBatch({}, [cancel, ...Array.from({ length: 40 }, () => ping)])
      expect(response.status).toBe(401)
      expect(await spans()).toEqual([])
    })

    it('records nothing for a batch over the engine batch limit', async () => {
      const response = await postBatch(
        { limits: { maxBatchSize: 2 } },
        Array.from({ length: 5 }, () => ping),
        'valid-token',
      )
      expect(response.status).toBe(413)
      expect(await spans()).toEqual([])
    })

    it.skipIf(onSdk)('marks notifications in a refused batch as failed', async () => {
      const response = await postBatch({}, [cancel, ping], 'valid-token')
      expect(response.status).toBe(400)
      const recorded = await spans()
      expect(recorded).toHaveLength(2)
      for (const span of recorded)
        expect(span.attributes['vercel.rpc.outcome']).toBe('request_error')
    })
  })

  it('records nothing when turned off', async () => {
    await using client = await serve({ tools: [add], tracing: false })
    await client.callTool({ name: 'add', arguments: { a: 1, b: 1 } })
    expect(await spans()).toEqual([])
  })

  it('records nothing, and still answers, when no tracer provider is registered', async () => {
    unregister()
    try {
      await using client = await serve({ tools: [add] })
      const result = await client.callTool({ name: 'add', arguments: { a: 1, b: 1 } })
      expect(result.isError).toBeFalsy()
      expect(await spans()).toEqual([])
    } finally {
      register()
    }
  })

  it("reports to Vercel's request telemetry as OTLP JSON when no provider is registered", async () => {
    const VERCEL = Symbol.for('@vercel/request-context')
    interface Sent {
      name: string
      traceId: string
      parentSpanId?: string
      spanId: string
      startTimeUnixNano: string
      endTimeUnixNano: string
      status: unknown
      events: unknown[]
      attributes: unknown[]
    }
    const reported: {
      resourceSpans: { resource: { attributes: unknown[] }; scopeSpans: { spans: Sent[] }[] }[]
    }[] = []
    const telemetry: {
      rootSpanContext?: { traceId: string; spanId: string; traceFlags: number }
      reportSpans: (data: (typeof reported)[number]) => void
    } = {
      rootSpanContext: {
        traceId: '0af7651916cd43dd8448eb211c80319c',
        spanId: 'b7ad6b7169203331',
        traceFlags: 0,
      },
      reportSpans: (data: (typeof reported)[number]) => reported.push(data),
    }
    Reflect.set(globalThis, VERCEL, { get: () => ({ telemetry }) })
    const boom = defineMcpTool({
      name: 'boom',
      handler: () => {
        throw new Error('boom')
      },
    })
    try {
      await using withProvider = await serve({ tools: [add] })
      await withProvider.callTool({ name: 'add', arguments: { a: 1, b: 1 } })
      expect(await span('tools/call add')).toBeDefined()
      expect(reported).toEqual([])

      unregister()
      await using client = await serve({ tools: [add, boom] })
      await client.callTool({ name: 'add', arguments: { a: 2, b: 3 } })
      await client.callTool({ name: 'boom', arguments: {} })
      await new Promise((resolve) => setTimeout(resolve, 10))

      const sent = reported.flatMap((data) => data.resourceSpans[0]!.scopeSpans[0]!.spans)
      const call = sent.find((span) => span.name === 'tools/call add')!
      expect(call).toMatchObject({
        traceId: '0af7651916cd43dd8448eb211c80319c',
        parentSpanId: 'b7ad6b7169203331',
        kind: 2,
        status: { code: 0 },
        flags: 769,
        events: [],
      })
      expect(call.spanId).toMatch(/^[0-9a-f]{16}$/)
      expect(BigInt(call.endTimeUnixNano)).toBeGreaterThanOrEqual(BigInt(call.startTimeUnixNano))
      expect(call.attributes).toEqual(
        expect.arrayContaining([
          { key: 'vercel.rpc.outcome', value: { stringValue: 'success' } },
          { key: 'gen_ai.tool.name', value: { stringValue: 'add' } },
          { key: 'mcp.response.bytes', value: { intValue: 40 } },
        ]),
      )
      expect(reported[0]!.resourceSpans[0]!.resource.attributes).toEqual([
        { key: 'service.name', value: { stringValue: 'nitro-mcp-toolkit' } },
      ])
      const failed = sent.find((span) => span.name === 'tools/call boom')!
      expect(failed.status).toEqual({ code: 2 })
      expect(failed.events[0]).toMatchObject({
        name: 'exception',
        attributes: expect.arrayContaining([
          { key: 'exception.message', value: { stringValue: 'boom' } },
        ]),
      })

      // Without Vercel's root span, spans join the request's traceparent instead.
      reported.length = 0
      telemetry.rootSpanContext = undefined
      await using traced = await serve(
        { tools: [add] },
        { headers: { traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' } },
      )
      await traced.callTool({ name: 'add', arguments: { a: 1, b: 2 } })
      await new Promise((resolve) => setTimeout(resolve, 10))
      const joined = reported
        .flatMap((data) => data.resourceSpans[0]!.scopeSpans[0]!.spans)
        .find((span) => span.name === 'tools/call add')!
      expect(joined).toMatchObject({
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        parentSpanId: '00f067aa0ba902b7',
      })
    } finally {
      Reflect.deleteProperty(globalThis, VERCEL)
      register()
    }
  })
})
