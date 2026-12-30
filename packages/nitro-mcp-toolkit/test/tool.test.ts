import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  createMcpHandler,
  defineMcpObserver,
  defineMcpTool,
  toolResult,
} from '../src/runtime/index.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import type { CallToolResult } from '../src/runtime/index.ts'

function serve(...tools: ReturnType<typeof defineMcpTool>[]) {
  return createMcpHandler({ name: 'test', version: '1.0.0', tools })
}

describe('observers', () => {
  it('reports each tool call once, keeping the error a throwing handler raised', async () => {
    const thrown = new Error('failed')
    const ends: { name: string; outcome: string; error: unknown; path: string }[] = []

    await using client = await createMcpTestClient(
      createMcpHandler({
        tools: [
          defineMcpTool({ name: 'ping', handler: () => 'pong' }),
          defineMcpTool({
            name: 'fail',
            handler: () => {
              throw thrown
            },
          }),
          defineMcpTool({
            name: 'soft',
            handler: () => ({ content: [{ type: 'text', text: 'no' }], isError: true }),
          }),
        ],
        observers: [
          defineMcpObserver({
            name: 'test',
            operation: (op) => ({
              end: ({ outcome, error, durationMs }) => {
                expect(durationMs).toBeGreaterThanOrEqual(0)
                ends.push({ name: op.name, outcome, error, path: op.event.url.pathname })
              },
            }),
          }),
        ],
      }),
    )

    await client.callTool({ name: 'ping' })
    const failed = await client.callTool({ name: 'fail' })
    await client.callTool({ name: 'soft' })

    expect(failed.isError).toBe(true)
    expect(ends).toEqual([
      { name: 'ping', outcome: 'success', error: undefined, path: '/mcp' },
      { name: 'fail', outcome: 'error', error: thrown, path: '/mcp' },
      { name: 'soft', outcome: 'tool_error', error: undefined, path: '/mcp' },
    ])
  })

  it('keeps an observer that throws away from the client', async () => {
    const errors: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      await using client = await createMcpTestClient(
        createMcpHandler({
          tools: [defineMcpTool({ name: 'ping', handler: () => 'pong' })],
          observers: [
            defineMcpObserver({
              name: 'broken',
              request: () => {
                throw new Error('request hook')
              },
              operation: () => ({
                end: () => Promise.reject(new Error('end hook')),
              }),
            }),
          ],
        }),
      )
      const result = await client.callTool({ name: 'ping' })
      expect(result.content).toEqual([{ type: 'text', text: 'pong' }])
      await new Promise((resolve) => setTimeout(resolve, 0))
    } finally {
      console.error = original
    }
    expect(errors.length).toBeGreaterThanOrEqual(2)
  })
})

describe('limits.maxBatchSize', () => {
  it('refuses a legacy batch over the limit before calling any tool', async () => {
    let calls = 0
    const handler = createMcpHandler({
      limits: { maxBatchSize: 1 },
      tools: [defineMcpTool({ name: 'ping', handler: () => String(++calls) })],
    })
    const call = (id: number) => ({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: 'ping', arguments: {} },
    })
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-06-18',
        },
        body: JSON.stringify([call(1), call(2)]),
      }),
    )
    expect(response.status).toBe(413)
    expect(calls).toBe(0)
  })
})

describe('defineMcpTool', () => {
  it('exposes the tool with its metadata and calls it', async () => {
    await using client = await createMcpTestClient(
      serve(
        defineMcpTool({
          name: 'greet',
          title: 'Greeter',
          description: 'Greet someone',
          inputSchema: z.object({ name: z.string() }),
          handler: ({ name }) => `Hello ${name}`,
        }),
      ),
    )

    const { tools } = await client.listTools()
    expect(tools).toHaveLength(1)
    expect(tools[0]).toMatchObject({
      name: 'greet',
      title: 'Greeter',
      description: 'Greet someone',
    })

    const result = await client.callTool({ name: 'greet', arguments: { name: 'Ada' } })
    expect(result.content).toEqual([{ type: 'text', text: 'Hello Ada' }])
  })

  it('takes no arguments when no input schema is declared', async () => {
    await using client = await createMcpTestClient(
      serve(
        defineMcpTool({
          name: 'ping',
          handler: () => 'pong',
        }),
      ),
    )

    const result = await client.callTool({ name: 'ping' })
    expect(result.content).toEqual([{ type: 'text', text: 'pong' }])
  })

  it('refuses arguments that do not satisfy the input schema', async () => {
    await using client = await createMcpTestClient(
      serve(
        defineMcpTool({
          name: 'greet',
          inputSchema: z.object({ name: z.string() }),
          handler: ({ name }) => name,
        }),
      ),
    )

    // Reported in-band rather than as a transport error, so the model can
    // correct itself and retry.
    const result = await client.callTool({ name: 'greet', arguments: { name: 42 } })
    expect(result.isError).toBe(true)
    expect(result.content).toMatchObject([
      { type: 'text', text: expect.stringContaining('expected string, received number') },
    ])
  })

  describe('return coercion', () => {
    it.for([
      ['string', 'hello', 'hello'],
      ['number', 42, '42'],
      ['boolean', true, 'true'],
    ] as const)('wraps a %s in text content', async ([, value, expected]) => {
      await using client = await createMcpTestClient(
        serve(
          defineMcpTool({
            name: 'value',
            handler: () => value,
          }),
        ),
      )

      const result = await client.callTool({ name: 'value' })
      expect(result.content).toEqual([{ type: 'text', text: expected }])
    })

    it('sends a plain object as compact JSON text and structuredContent', async () => {
      await using client = await createMcpTestClient(
        serve(
          defineMcpTool({
            name: 'value',
            handler: () => ({ a: 1 }),
          }),
        ),
      )

      const result = await client.callTool({ name: 'value' })
      expect(result.content).toEqual([{ type: 'text', text: '{"a":1}' }])
      expect(result.structuredContent).toEqual({ a: 1 })
    })

    it('passes a full result through untouched', async () => {
      const passthrough: CallToolResult = {
        content: [{ type: 'text', text: 'raw' }],
        _meta: { marker: true },
      }
      await using client = await createMcpTestClient(
        serve(
          defineMcpTool({
            name: 'value',
            handler: () => passthrough,
          }),
        ),
      )

      const result = await client.callTool({ name: 'value' })
      expect(result.content).toEqual([{ type: 'text', text: 'raw' }])
      expect(result._meta).toMatchObject({ marker: true })
    })
  })

  it('sends a plain value as structuredContent when an output schema is declared', async () => {
    await using client = await createMcpTestClient(
      serve(
        defineMcpTool({
          name: 'bmi',
          inputSchema: z.object({ weightKg: z.number(), heightM: z.number() }),
          outputSchema: z.object({ bmi: z.number() }),
          handler: ({ weightKg, heightM }) => ({ bmi: weightKg / (heightM * heightM) }),
        }),
      ),
    )

    const result = await client.callTool({ name: 'bmi', arguments: { weightKg: 70, heightM: 2 } })
    expect(result.structuredContent).toEqual({ bmi: 17.5 })
    expect(result.content).toEqual([{ type: 'text', text: '{"bmi":17.5}' }])
  })

  it('sends the value its output schema parsed, with defaults and pipes applied', async () => {
    await using client = await createMcpTestClient(
      serve(
        defineMcpTool({
          name: 'profile',
          outputSchema: z.object({
            name: z.string(),
            tags: z.array(z.string()).default([]),
            age: z.string().pipe(z.coerce.number()),
          }),
          handler: () => ({ name: 'Ada', age: '36' }),
        }),
      ),
    )

    const result = await client.callTool({ name: 'profile' })
    expect(result.structuredContent).toEqual({ name: 'Ada', tags: [], age: 36 })
    expect(result.content).toEqual([{ type: 'text', text: '{"name":"Ada","tags":[],"age":36}' }])
  })

  it('sends the parsed value of an explicit result, keeping its own content', async () => {
    await using client = await createMcpTestClient(
      serve(
        defineMcpTool({
          name: 'explicit',
          outputSchema: z.object({ tags: z.array(z.string()).default([]) }),
          handler: () =>
            toolResult({ content: [{ type: 'text', text: 'none' }], structuredContent: {} }),
        }),
        defineMcpTool({
          name: 'bare',
          outputSchema: z.object({ tags: z.array(z.string()).default([]) }),
          handler: () => toolResult({ content: [], structuredContent: {} }),
        }),
      ),
    )

    const explicit = await client.callTool({ name: 'explicit' })
    expect(explicit.structuredContent).toEqual({ tags: [] })
    expect(explicit.content).toEqual([{ type: 'text', text: 'none' }])
    const bare = await client.callTool({ name: 'bare' })
    expect(bare.content).toEqual([{ type: 'text', text: '{"tags":[]}' }])
  })

  // An output schema is a promise about the return shape, so it must win over
  // the heuristic that spots a protocol result — otherwise any schema
  // describing a `content` array would break the tool.
  it('honours an output schema whose shape looks like a protocol result', async () => {
    await using client = await createMcpTestClient(
      serve(
        defineMcpTool({
          name: 'page',
          outputSchema: z.object({ content: z.array(z.string()) }),
          handler: () => ({ content: ['a', 'b'] }),
        }),
      ),
    )

    const result = await client.callTool({ name: 'page' })
    expect(result.isError).toBeFalsy()
    expect(result.structuredContent).toEqual({ content: ['a', 'b'] })
  })

  it('rejects a return that violates its own outputSchema as a protocol error', async () => {
    await using client = await createMcpTestClient(
      serve(
        defineMcpTool({
          name: 'bad-shape',
          outputSchema: z.object({ bmi: z.number() }),
          // `NaN` is a `number` to TypeScript but not to Zod, so this is a
          // genuine runtime mismatch rather than a type-checking workaround.
          handler: () => ({ bmi: Number.NaN }),
        }),
      ),
    )

    await expect(client.callTool({ name: 'bad-shape' })).rejects.toThrow(
      /does not match its outputSchema/,
    )
  })

  it('turns a thrown error into an error result that keeps its message on the server', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('SELECT * FROM users failed')
    await using client = await createMcpTestClient(
      serve(
        defineMcpTool({
          name: 'boom',
          handler: () => {
            throw error
          },
        }),
      ),
    )

    const result = await client.callTool({ name: 'boom' })
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      {
        type: 'text',
        text: expect.stringMatching(
          /^\[500\] mcp\.TOOL_FAILED: The tool "boom" failed on the server\.\nWhy: .+\nFix: .+\nMore info: https:\/\/mcp-toolkit\.nuxt\.dev\/1\.x\/reference\/errors#mcptool_failed$/,
        ),
      },
    ])
    expect(JSON.stringify(result.content)).not.toContain('SELECT')
    expect(logged).toHaveBeenCalledWith('[nitro-mcp-toolkit] The tool "boom" failed:', error)
    logged.mockRestore()
  })

  it('sends the message of a thrown error in development', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await using client = await createMcpTestClient(
      serve(
        defineMcpTool({
          name: 'boom',
          handler: () => {
            throw new Error('SELECT * FROM users failed')
          },
        }),
      ),
    )

    expect((await client.callTool({ name: 'boom' })).content).toEqual([
      { type: 'text', text: 'SELECT * FROM users failed' },
    ])
    logged.mockRestore()
    vi.unstubAllEnvs()
  })
})
