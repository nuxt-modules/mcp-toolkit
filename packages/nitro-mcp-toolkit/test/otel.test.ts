import { SpanKind, SpanStatusCode, context, propagation } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createMcpHandler, defineMcpResource, defineMcpTool } from '../src/runtime/index.ts'
import { otel } from '../src/runtime/otel.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import type { McpHandlerOptions } from '../src/runtime/index.ts'

const exporter = new InMemorySpanExporter()
const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })
const tracer = provider.getTracer('test')

beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
  propagation.setGlobalPropagator(new W3CTraceContextPropagator())
})
afterAll(() => {
  context.disable()
  propagation.disable()
})
beforeEach(() => exporter.reset())

function serve(options: McpHandlerOptions, observer = otel({ tracer })) {
  return createMcpTestClient(
    createMcpHandler({ name: 'traced', version: '1.0.0', ...options, observers: [observer] }),
  )
}

const spans = () => exporter.getFinishedSpans()

describe('otel()', () => {
  it('traces a tool call as a server span named after the semantic conventions', async () => {
    await using client = await serve({
      tools: [
        defineMcpTool({
          name: 'add',
          inputSchema: z.object({ a: z.number(), b: z.number() }),
          handler: ({ a, b }) => a + b,
        }),
      ],
    })

    await client.callTool({ name: 'add', arguments: { a: 2, b: 3 } })

    const [span] = spans()
    expect(spans()).toHaveLength(1)
    expect(span?.name).toBe('tools/call add')
    expect(span?.kind).toBe(SpanKind.SERVER)
    expect(span?.status.code).toBe(SpanStatusCode.UNSET)
    expect(span?.attributes).toMatchObject({
      'mcp.method.name': 'tools/call',
      'gen_ai.tool.name': 'add',
      'gen_ai.operation.name': 'execute_tool',
      'mcp.protocol.version': '2026-07-28',
    })
    expect(span?.attributes['jsonrpc.request.id']).toEqual(expect.any(String))
    expect(span?.attributes).not.toHaveProperty('gen_ai.tool.call.arguments')
    expect(span?.attributes).not.toHaveProperty('gen_ai.tool.call.result')
  })

  it('marks a thrown error and an isError result as failed, with different error types', async () => {
    await using client = await serve({
      tools: [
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
      ],
    })

    await client.callTool({ name: 'boom' })
    await client.callTool({ name: 'soft' })

    const [boom, soft] = spans()
    expect(boom?.status.code).toBe(SpanStatusCode.ERROR)
    expect(boom?.attributes['error.type']).toBe('TypeError')
    expect(boom?.events.map((event) => event.name)).toEqual(['exception'])
    expect(soft?.status.code).toBe(SpanStatusCode.ERROR)
    expect(soft?.attributes['error.type']).toBe('tool_error')
    expect(soft?.events).toEqual([])
  })

  it("continues the client's trace from _meta and parents the handler's own spans", async () => {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'
    const clientSpanId = '00f067aa0ba902b7'
    await using client = await serve({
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
    })

    await client.callTool({
      name: 'fetch-user',
      _meta: { traceparent: `00-${traceId}-${clientSpanId}-01` },
    })

    const query = spans().find((span) => span.name === 'db.query')
    const call = spans().find((span) => span.name === 'tools/call fetch-user')
    expect(call?.spanContext().traceId).toBe(traceId)
    expect(call?.parentSpanContext?.spanId).toBe(clientSpanId)
    expect(query?.spanContext().traceId).toBe(traceId)
    expect(query?.parentSpanContext?.spanId).toBe(call?.spanContext().spanId)
  })

  it('captures arguments and results only when asked, through the redaction function', async () => {
    await using client = await serve(
      {
        tools: [
          defineMcpTool({
            name: 'login',
            inputSchema: z.object({ user: z.string(), password: z.string() }),
            handler: ({ user }) => ({ welcome: user }),
          }),
        ],
      },
      otel({
        tracer,
        captureArguments: (args) =>
          typeof args === 'object' && args !== null ? { ...args, password: '[redacted]' } : args,
        captureResult: true,
      }),
    )

    await client.callTool({ name: 'login', arguments: { user: 'ada', password: 'hunter2' } })

    const [span] = spans()
    expect(span?.attributes['gen_ai.tool.call.arguments']).toBe(
      JSON.stringify({ user: 'ada', password: '[redacted]' }),
    )
    expect(JSON.stringify(span?.attributes)).not.toContain('hunter2')
    expect(span?.attributes['gen_ai.tool.call.result']).toContain('ada')
  })

  it('keeps resource URIs out of the span name', async () => {
    await using client = await serve({
      resources: [
        defineMcpResource({
          name: 'page',
          uriTemplate: 'docs://pages/{slug}',
          handler: (uri, { slug }) => slug,
        }),
      ],
    })

    await client.readResource({ uri: 'docs://pages/intro' })

    const [span] = spans()
    expect(span?.name).toBe('resources/read')
    expect(span?.attributes['mcp.resource.uri']).toBe('docs://pages/intro')
  })
})
